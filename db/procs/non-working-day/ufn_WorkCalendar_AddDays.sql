-- ufn_WorkCalendar_AddDays — the day @Days working days after @Date (before it when negative) on a
-- project's working calendar. The twin of addWorkingDays in
-- src/modules/key-deliverables/schemas/work-calendar.ts, which must give the same answer.
--   'Calendar' (or no mode) counts every day and reads no holidays: plain DATEADD, so a project
--   that never chose a working week schedules exactly as before.
--   Any other mode counts a day when its weekday is in @WorkweekMask (bit n = weekday n, Sunday =
--   0) and it is not a live statutory holiday (app.NonWorkingDay, DayKind 'holiday'). Personal
--   vacation and days off are never read: they belong to one person, not to the plan.
--   @Days = 0 is @Date itself, working or not.
-- Bounded: at most 7 calendar days per working day plus @HolidaySlack are looked at, so a mask or
-- a run of holidays that leaves no working day still returns the last day it reached.
-- Weekdays come from the distance to a known Sunday, never DATEPART(WEEKDAY), so SET DATEFIRST
-- cannot change the answer. Procs only; the application never calls it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_WorkCalendar_AddDays
(
    @WorkingDaysMode VARCHAR(12),
    @WorkweekMask    TINYINT,
    @Date            DATE,
    @Days            INT
)
RETURNS DATE
AS
BEGIN
    IF @Date IS NULL OR @Days IS NULL
        RETURN NULL;
    IF @WorkingDaysMode IS NULL OR @WorkingDaysMode = 'Calendar' OR @Days = 0
        RETURN DATEADD(DAY, @Days, @Date);

    DECLARE @HolidaySlack INT = 3660;
    DECLARE @Step INT = CASE WHEN @Days > 0 THEN 1 ELSE -1 END;
    DECLARE @Left INT = ABS(@Days);
    DECLARE @MaxScan INT = 7 * ABS(@Days) + @HolidaySlack;
    DECLARE @Scanned INT = 0;
    DECLARE @Day DATE = @Date;

    WHILE @Left > 0 AND @Scanned < @MaxScan
    BEGIN
        SET @Day = DATEADD(DAY, @Step, @Day);
        SET @Scanned = @Scanned + 1;
        IF (@WorkweekMask & POWER(2, ((DATEDIFF(DAY, '19000107', @Day) % 7) + 7) % 7)) <> 0
           AND NOT EXISTS (SELECT 1 FROM app.NonWorkingDay
                           WHERE DayKind = N'holiday' AND IsDeleted = 0 AND [Date] = @Day)
            SET @Left = @Left - 1;
    END;

    RETURN @Day;
END;
GO
