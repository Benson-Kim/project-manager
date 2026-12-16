-- usp_NonWorkingDay_List — the days in a window that are not worked: every statutory holiday,
--   which is app-wide, the actor's own days, and the time off recorded for people (ADR-0089).
--   Another account's own days are never returned. The kind, mark and note of a person's day are
--   read only by that person and by those who may change their days
--   (dbo.ufn_Person_CanSetTimeOff); everyone else learns only that the person is away, as a plain
--   day off, never why or with what note.
-- The calendar asks for its six-week grid; the duration sums ask for a few years, so the window
--   is capped at 1100 days.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NonWorkingDay_List
    @ActorUserId INT,
    @From        DATE,
    @To          DATE
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @From IS NULL OR @To IS NULL OR @To < @From OR DATEDIFF(DAY, @From, @To) + 1 > 1100
        THROW 50004, N'VALIDATION:Choose a window of 1 to 1100 days', 1;


    SELECT d.NonWorkingDayId, d.UserId,
           COALESCE(d.PersonId, own.PersonId) AS PersonId, p.DisplayName AS PersonName,
           d.[Date],
           CASE WHEN v.SeesWhy = 1 THEN d.DayKind ELSE N'off' END AS DayKind,
           CASE WHEN v.SeesWhy = 1 THEN d.Icon ELSE N'tent' END AS Icon,
           CASE WHEN v.SeesWhy = 1 THEN d.Note END AS Note,
           CAST(CASE WHEN d.PersonId IS NOT NULL THEN ISNULL(cs.CanSet, 0)
                     WHEN d.UserId = @ActorUserId THEN 1
                     WHEN d.UserId IS NULL AND @ActorRole = N'Admin' THEN 1 ELSE 0 END AS BIT) AS CanEdit,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.NonWorkingDay d
    LEFT JOIN app.Person own ON own.UserId = d.UserId AND own.IsDeleted = 0
    LEFT JOIN app.Person p ON p.PersonId = COALESCE(d.PersonId, own.PersonId) AND p.IsDeleted = 0
    OUTER APPLY dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, d.PersonId) cs
    CROSS APPLY (SELECT SeesWhy = CASE
                     WHEN d.UserId IS NULL AND d.PersonId IS NULL THEN 1
                     WHEN d.UserId = @ActorUserId OR p.UserId = @ActorUserId THEN 1
                     WHEN cs.CanSet = 1 THEN 1
                     ELSE 0 END) v
    WHERE d.IsDeleted = 0
      AND d.[Date] BETWEEN @From AND @To
      AND (d.UserId IS NULL OR d.UserId = @ActorUserId)
    ORDER BY d.[Date], d.NonWorkingDayId;
END;
GO
