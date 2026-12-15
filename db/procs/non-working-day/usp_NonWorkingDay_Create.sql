-- usp_NonWorkingDay_Create — marks a batch of days as not worked, picked together in the mini
--   calendar. @Dates is a JSON array of "YYYY-MM-DD", at most 62 of them.
-- Two scopes, neither of them a project's:
--   * a vacation, sick, training or other day off is one person's (ADR-0089). @PersonId NULL
--     means the actor's own days, kept on the account. Whoever sets someone's days must be allowed to
--     (internal.usp_NonWorkingDay_AssertOwner). Several people away on one date is ordinary, and one
--     person may have several entries on one day;
--   * a statutory holiday is set once for the whole app and shows on every project, so it is
--     Admin only, as the app-wide link settings are, and belongs to nobody.
-- An entry that is already there (same owner, day, kind and note) is left as it is, so re-saving
--   a month is harmless. A date keeps one statutory holiday.
-- THROW 50001 NOT_FOUND : the person. THROW 50003 FORBIDDEN_ROW : access.
-- THROW 50004 VALIDATION : the dates, kind or icon.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NonWorkingDay_Create
    @DayKind     NVARCHAR(20),
    @Icon        NVARCHAR(20),
    @Note        NVARCHAR(120) = NULL,
    @Dates       NVARCHAR(MAX),
    @ActorUserId INT,
    @PersonId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @DayKind NOT IN (N'vacation', N'holiday', N'off', N'sick', N'training')
        THROW 50004, N'VALIDATION:Choose what these days are', 1;

    IF @Icon NOT IN (N'sun', N'palm-tree', N'tent', N'beach-umbrella', N'aeroplane', N'suitcase',
                     N'thermometer', N'books')
        THROW 50004, N'VALIDATION:Choose one of the marks offered', 1;

    IF @DayKind = N'holiday' AND @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can set a statutory holiday', 1;

    IF @DayKind = N'holiday' AND @PersonId IS NOT NULL
        THROW 50004, N'VALIDATION:A statutory holiday is everyone''s, not one person''s', 1;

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

    IF @PersonId IS NOT NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @PersonId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:That person is no longer in the list', 1;
        EXEC internal.usp_NonWorkingDay_AssertOwner
             @ActorUserId = @ActorUserId, @ActorRole = @ActorRole, @PersonId = @PersonId;
    END;

    -- One's own days carry the account, a person's days the person (CK_NonWorkingDay_Scope).
    DECLARE @OwnerUserId INT =
        CASE WHEN @DayKind = N'holiday' OR @PersonId IS NOT NULL THEN NULL ELSE @ActorUserId END;

    BEGIN TRAN;

    DECLARE @Added TABLE (NonWorkingDayId INT PRIMARY KEY);

    INSERT INTO app.NonWorkingDay (UserId, PersonId, [Date], DayKind, Icon, Note, CreatedBy)
    OUTPUT inserted.NonWorkingDayId INTO @Added (NonWorkingDayId)
    SELECT @OwnerUserId, @PersonId, w.[Date], @DayKind, @Icon, @Note, @ActorUserId
    FROM @Wanted w
    WHERE NOT EXISTS (
        SELECT 1 FROM app.NonWorkingDay d WITH (UPDLOCK, HOLDLOCK)
        WHERE d.IsDeleted = 0
          AND d.[Date] = w.[Date]
          AND ((@PersonId IS NULL AND @OwnerUserId IS NULL
                AND d.UserId IS NULL AND d.PersonId IS NULL)
               OR (((@PersonId IS NOT NULL AND d.PersonId = @PersonId)
                    OR (@PersonId IS NULL AND d.UserId = @OwnerUserId))
                   AND d.DayKind = @DayKind
                   AND ISNULL(d.Note, N'') = ISNULL(@Note, N'')))
    );

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    SELECT @ActorUserId, N'Create', N'app.NonWorkingDay', CAST(d.NonWorkingDayId AS NVARCHAR(64)),
           (SELECT d.NonWorkingDayId, d.UserId, d.PersonId, d.[Date], d.DayKind, d.Icon, d.Note
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM app.NonWorkingDay d
    JOIN @Added a ON a.NonWorkingDayId = d.NonWorkingDayId;

    COMMIT;

    SELECT d.NonWorkingDayId, d.UserId,
           COALESCE(d.PersonId, own.PersonId) AS PersonId, p.DisplayName AS PersonName,
           d.[Date], d.DayKind, d.Icon, d.Note, CAST(1 AS BIT) AS CanEdit,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.NonWorkingDay d
    LEFT JOIN app.Person own ON own.UserId = d.UserId AND own.IsDeleted = 0
    LEFT JOIN app.Person p ON p.PersonId = COALESCE(d.PersonId, own.PersonId)
    JOIN @Added a ON a.NonWorkingDayId = d.NonWorkingDayId
    ORDER BY d.[Date];
END;
GO
