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

    SELECT d.NonWorkingDayId, d.UserId, d.[Date], d.DayKind, d.Icon, d.Note,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.NonWorkingDay d
    WHERE d.IsDeleted = 0
      AND d.[Date] BETWEEN @From AND @To
      AND (d.UserId IS NULL OR d.UserId = @ActorUserId)
    ORDER BY d.[Date], d.NonWorkingDayId;
END;
GO
