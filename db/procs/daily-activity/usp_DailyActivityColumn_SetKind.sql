-- usp_DailyActivityColumn_SetKind — change what an added register column holds (ADR-0067), only while
--   it holds no value, so no value is ever reinterpreted or lost. A choice list given this way
--   starts with @OptionsJson; leaving the choice kind retires its options.
-- Access: Contributor + daily-activities:update. A stale @RowVer answers 409.
-- THROW 50004 VALIDATION : the column holds values, or the kind or choices are wrong.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityColumn_SetKind
    @DailyActivityColumnId INT,
    @Kind                VARCHAR(20),
    @OptionsJson         NVARCHAR(MAX) = NULL,
    @RowVer              BIGINT,
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @CurrentVer BIGINT, @OldKind VARCHAR(20), @DisplayName NVARCHAR(255);
    SELECT @Found = 1, @ProjectId = ProjectId, @CurrentVer = CAST(RowVer AS BIGINT), @OldKind = Kind, @DisplayName = NULLIF(LEFT(Name, 255), N'')
    FROM app.DailyActivityColumn WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Column not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'daily-activities:update', @AllowProjectless = 1;

    IF @Kind IS NULL OR @Kind NOT IN ('date', 'text', 'document', 'choice')
        THROW 50004, N'VALIDATION:Pick what the column holds', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    DECLARE @Options TABLE (Label NVARCHAR(200) NOT NULL, Place INT NOT NULL);
    IF @Kind = 'choice' AND @OldKind <> 'choice'
    BEGIN
        IF @OptionsJson IS NULL OR ISJSON(@OptionsJson) = 0
            THROW 50004, N'VALIDATION:A choice list needs at least one choice', 1;
        INSERT INTO @Options (Label, Place)
        SELECT TRIM([value]), CAST([key] AS INT) FROM OPENJSON(@OptionsJson) WHERE [type] = 1;
        DELETE FROM @Options WHERE Label = N'';
        IF NOT EXISTS (SELECT 1 FROM @Options) OR (SELECT COUNT(*) FROM @Options) > 50
            THROW 50004, N'VALIDATION:A choice list has 1 to 50 choices', 1;
        IF EXISTS (SELECT 1 FROM @Options WHERE LEN(Label) > 80)
            THROW 50004, N'VALIDATION:A choice has at most 80 characters', 1;
        IF (SELECT COUNT(DISTINCT UPPER(Label)) FROM @Options) <> (SELECT COUNT(*) FROM @Options)
            THROW 50005, N'DUPLICATE:Each choice appears once', 1;
    END;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = DailyActivityColumnId FROM app.DailyActivityColumn WITH (UPDLOCK, HOLDLOCK)
    WHERE DailyActivityColumnId = @DailyActivityColumnId;

    IF EXISTS (SELECT 1 FROM app.DailyActivityCell AS c WITH (HOLDLOCK)
               JOIN app.DailyActivity AS e ON e.DailyActivityId = c.DailyActivityId
               WHERE c.DailyActivityColumnId = @DailyActivityColumnId AND e.IsDeleted = 0)
        THROW 50004, N'VALIDATION:This column holds values, so what it holds cannot change. Add a new column instead', 1;

    UPDATE app.DailyActivityColumn SET Kind = @Kind, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    IF @Kind <> 'choice'
        UPDATE app.DailyActivityColumnOption
        SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
        WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0;
    INSERT INTO app.DailyActivityColumnOption (DailyActivityColumnId, ProjectId, Label, SortOrder, CreatedBy)
    SELECT @DailyActivityColumnId, @ProjectId, Label, Place + 1, @ActorUserId FROM @Options;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'SetKind', N'app.DailyActivityColumn', CAST(@DailyActivityColumnId AS NVARCHAR(64)),
            @DisplayName,
            (SELECT @OldKind AS kind FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            (SELECT @Kind AS kind FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT DailyActivityColumnId, Name, Kind, SortOrder, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.DailyActivityColumn WHERE DailyActivityColumnId = @DailyActivityColumnId;
END;
GO
