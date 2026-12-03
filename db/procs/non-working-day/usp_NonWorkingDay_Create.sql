-- usp_NonWorkingDay_Create — marks a batch of days as not worked, picked together in the mini
--   calendar. @Dates is a JSON array of "YYYY-MM-DD", at most 62 of them.
-- Two scopes, neither of them a project's:
--   * a vacation day or a day off is the actor's own, so the row is keyed to @ActorUserId and
--     nobody else can see or remove it;
--   * a statutory holiday is set once for the whole app and shows on every project, so it is
--     Admin only, as the app-wide link settings are.
-- A day already marked in the same scope is left as it is, so re-saving a month is harmless.
-- THROW 50003 FORBIDDEN_ROW : access. THROW 50004 VALIDATION : the dates, kind or icon.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NonWorkingDay_Create
    @DayKind     NVARCHAR(20),
    @Icon        NVARCHAR(20),
    @Note        NVARCHAR(120) = NULL,
    @Dates       NVARCHAR(MAX),
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @DayKind NOT IN (N'vacation', N'holiday', N'off')
        THROW 50004, N'VALIDATION:Choose vacation, statutory holiday or a day off', 1;

    IF @Icon NOT IN (N'sun', N'palm-tree', N'tent', N'beach-umbrella', N'aeroplane', N'suitcase')
        THROW 50004, N'VALIDATION:Choose one of the marks offered', 1;

    IF @DayKind = N'holiday' AND @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can set a statutory holiday', 1;

    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');
    IF @Note IS NOT NULL
       AND (LEN(@Note) > 120 OR @Note COLLATE Latin1_General_BIN2 LIKE N'%<[A-Za-z!/]%')
        THROW 50004, N'VALIDATION:Check the note', 1;

    IF @Dates IS NULL OR ISJSON(@Dates) <> 1 OR LEFT(LTRIM(@Dates), 1) <> N'['
        THROW 50004, N'VALIDATION:Pick the days on the calendar', 1;

    IF EXISTS (SELECT 1 FROM OPENJSON(@Dates)
               WHERE [type] <> 1 OR TRY_CONVERT(DATE, [value], 23) IS NULL
                  OR LEN([value]) <> 10)
        THROW 50004, N'VALIDATION:Pick the days on the calendar', 1;

    DECLARE @Wanted TABLE ([Date] DATE PRIMARY KEY);
    INSERT INTO @Wanted ([Date])
    SELECT DISTINCT TRY_CONVERT(DATE, [value], 23) FROM OPENJSON(@Dates);

    DECLARE @Count INT = (SELECT COUNT(*) FROM @Wanted);
    IF @Count = 0 OR @Count > 62
        THROW 50004, N'VALIDATION:Pick between 1 and 62 days', 1;

    DECLARE @OwnerUserId INT = CASE WHEN @DayKind = N'holiday' THEN NULL ELSE @ActorUserId END;

    BEGIN TRAN;

    DECLARE @Added TABLE (NonWorkingDayId INT PRIMARY KEY);

    INSERT INTO app.NonWorkingDay (UserId, [Date], DayKind, Icon, Note, CreatedBy)
    OUTPUT inserted.NonWorkingDayId INTO @Added (NonWorkingDayId)
    SELECT @OwnerUserId, w.[Date], @DayKind, @Icon, @Note, @ActorUserId
    FROM @Wanted w
    WHERE NOT EXISTS (
        SELECT 1 FROM app.NonWorkingDay d WITH (UPDLOCK, HOLDLOCK)
        WHERE d.IsDeleted = 0
          AND d.[Date] = w.[Date]
          AND ((@OwnerUserId IS NULL AND d.UserId IS NULL)
               OR d.UserId = @OwnerUserId)
    );

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    SELECT @ActorUserId, N'Create', N'app.NonWorkingDay', CAST(d.NonWorkingDayId AS NVARCHAR(64)),
           (SELECT d.NonWorkingDayId, d.UserId, d.[Date], d.DayKind, d.Icon, d.Note
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM app.NonWorkingDay d
    JOIN @Added a ON a.NonWorkingDayId = d.NonWorkingDayId;

    COMMIT;

    SELECT d.NonWorkingDayId, d.UserId, d.[Date], d.DayKind, d.Icon, d.Note,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.NonWorkingDay d
    JOIN @Added a ON a.NonWorkingDayId = d.NonWorkingDayId
    ORDER BY d.[Date];
END;
GO
