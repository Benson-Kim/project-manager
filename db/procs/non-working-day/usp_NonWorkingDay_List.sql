-- usp_NonWorkingDay_List — the days in a window that are not worked: every statutory holiday,
--   which is app-wide, plus the actor's own vacation days and days off. Nobody else's personal
--   days are ever returned.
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

    -- Holidays, the actor's own days, and everyone's time off (ADR-0089). A person's note is read
    -- only by those who may change their days; the others see the kind.
    SELECT d.NonWorkingDayId, d.UserId,
           COALESCE(d.PersonId, own.PersonId) AS PersonId, p.DisplayName AS PersonName,
           d.[Date], d.DayKind, d.Icon,
           CASE WHEN d.PersonId IS NULL OR cs.CanSet = 1 THEN d.Note END AS Note,
           CAST(CASE WHEN d.PersonId IS NOT NULL THEN cs.CanSet
                     WHEN d.UserId IS NOT NULL THEN 1
                     WHEN @ActorRole = N'Admin' THEN 1 ELSE 0 END AS BIT) AS CanEdit,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.NonWorkingDay d
    LEFT JOIN app.Person own ON own.UserId = d.UserId AND own.IsDeleted = 0
    LEFT JOIN app.Person p ON p.PersonId = COALESCE(d.PersonId, own.PersonId)
    OUTER APPLY dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, d.PersonId) cs
    WHERE d.IsDeleted = 0
      AND d.[Date] BETWEEN @From AND @To
      AND (d.UserId IS NULL OR d.UserId = @ActorUserId)
    ORDER BY d.[Date], d.NonWorkingDayId;
END;
GO
