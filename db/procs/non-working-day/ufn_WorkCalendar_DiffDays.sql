-- ufn_WorkCalendar_DiffDays — the working days from @Start to @End on a project's working
-- calendar: those in (@Start, @End], negative when @End is earlier. The twin of diffWorkingDays in
-- src/modules/key-deliverables/schemas/work-calendar.ts, which must give the same answer, so
-- dbo.ufn_WorkCalendar_AddDays(@Start, this) is @End whenever @End is a working day.
--   'Calendar' (or no mode) counts every day: plain DATEDIFF.
--   Any other mode counts the days whose weekday is in @WorkweekMask (bit n = weekday n, Sunday =
--   0) less the live statutory holidays on those weekdays (app.NonWorkingDay, DayKind 'holiday').
-- Bounded: whole weeks are counted at once, so the loop looks at fewer than seven days, and the
-- holidays are one indexed count.
-- Weekdays come from the distance to a known Sunday, never DATEPART(WEEKDAY), so SET DATEFIRST
-- cannot change the answer. Procs only; the application never calls it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_WorkCalendar_DiffDays
(
    @WorkingDaysMode VARCHAR(12),
    @WorkweekMask    TINYINT,
    @Start           DATE,
    @End             DATE
)
RETURNS INT
AS
BEGIN
    IF @Start IS NULL OR @End IS NULL
        RETURN NULL;
    IF @WorkingDaysMode IS NULL OR @WorkingDaysMode = 'Calendar'
        RETURN DATEDIFF(DAY, @Start, @End);

    DECLARE @Sign INT = 1, @From DATE = @Start, @To DATE = @End;
    IF @End < @Start
        SELECT @Sign = -1, @From = @End, @To = @Start;

    DECLARE @Span INT = DATEDIFF(DAY, @From, @To);
    DECLARE @PerWeek INT =
          (@WorkweekMask & 1) / 1 + (@WorkweekMask & 2) / 2 + (@WorkweekMask & 4) / 4
        + (@WorkweekMask & 8) / 8 + (@WorkweekMask & 16) / 16 + (@WorkweekMask & 32) / 32
        + (@WorkweekMask & 64) / 64;
    DECLARE @Count INT = (@Span / 7) * @PerWeek;
    DECLARE @Day DATE = DATEADD(DAY, (@Span / 7) * 7 + 1, @From);

    WHILE @Day <= @To
    BEGIN
        IF (@WorkweekMask & POWER(2, ((DATEDIFF(DAY, '19000107', @Day) % 7) + 7) % 7)) <> 0
            SET @Count = @Count + 1;
        SET @Day = DATEADD(DAY, 1, @Day);
    END;

    SET @Count = @Count - (
        SELECT COUNT(*)
        FROM app.NonWorkingDay
        WHERE DayKind = N'holiday' AND IsDeleted = 0
          AND [Date] > @From AND [Date] <= @To
          AND (@WorkweekMask & POWER(2, ((DATEDIFF(DAY, '19000107', [Date]) % 7) + 7) % 7)) <> 0
    );

    RETURN @Sign * @Count;
END;
GO
