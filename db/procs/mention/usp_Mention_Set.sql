-- usp_Mention_Set — rewrite the mentions of one record from the text that was just saved
-- (migration 106). The caller reads the stakeholder ids out of the sanitised HTML and sends them
-- as a JSON array of numbers; this proc makes the rows match that list and nothing else, so a name
-- deleted from the text loses its row on the next save.
-- @ProjectId is the record's own project. A stakeholder who is not a live stakeholder of that
--   project is dropped silently rather than refused: the text may name somebody who has since left,
--   and a save must never fail because of it. That check is what stops a mention addressing
--   somebody on a project the writer cannot see, and it runs with those rows locked
--   (UPDLOCK, HOLDLOCK) so a concurrent usp_Stakeholder_Delete lands before it or waits.
-- @MeetingId: the meeting to open from the list, when the record belongs to one.
-- Access: Contributor on the record's project, or a per-person grant (meetings:update, ADR-0024)
--   — writing the text is what makes a mention, so the caller has already been checked; this
--   re-checks rather than trusting it.
-- VALIDATION 50004: @EntityName empty, @StakeholderIdsJson not a JSON array, or more than 200 ids.
-- One audit row (SetMentions) holds the before and after lists.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Mention_Set
    @EntityName         NVARCHAR(100),
    @EntityId           INT,
    @ProjectId          INT,
    @MeetingId          INT = NULL,
    @StakeholderIdsJson NVARCHAR(MAX),
    @ActorUserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF NULLIF(TRIM(@EntityName), N'') IS NULL
        THROW 50004, N'VALIDATION:EntityName is required', 1;
    IF ISJSON(@StakeholderIdsJson) = 0 OR LEFT(TRIM(@StakeholderIdsJson), 1) <> N'['
        THROW 50004, N'VALIDATION:StakeholderIdsJson must be a JSON array', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'meetings:update', @AllowProjectless = 0;

    DECLARE @Wanted TABLE (StakeholderId INT NOT NULL PRIMARY KEY);
    INSERT INTO @Wanted (StakeholderId)
    SELECT DISTINCT TRY_CAST(j.[value] AS INT)
    FROM OPENJSON(@StakeholderIdsJson) AS j
    WHERE TRY_CAST(j.[value] AS INT) IS NOT NULL;

    IF (SELECT COUNT(*) FROM @Wanted) > 200
        THROW 50004, N'VALIDATION:A record may name at most 200 people', 1;

    BEGIN TRAN;

    -- Only this project's own live stakeholders stay in the list.
    DELETE w
    FROM @Wanted AS w
    WHERE NOT EXISTS (SELECT 1 FROM app.Stakeholder AS s WITH (UPDLOCK, HOLDLOCK)
                      WHERE s.StakeholderId = w.StakeholderId
                        AND s.ProjectId = @ProjectId AND s.IsDeleted = 0);

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT StakeholderId FROM app.Mention
         WHERE EntityName = @EntityName AND EntityId = @EntityId AND IsDeleted = 0
         ORDER BY StakeholderId
         FOR JSON PATH);

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    UPDATE m SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.Mention AS m
    WHERE m.EntityName = @EntityName AND m.EntityId = @EntityId AND m.IsDeleted = 0
      AND NOT EXISTS (SELECT 1 FROM @Wanted AS w WHERE w.StakeholderId = m.StakeholderId);

    INSERT INTO app.Mention ([ProjectId], [StakeholderId], [EntityName], [EntityId], [MeetingId], CreatedBy)
    SELECT @ProjectId, w.StakeholderId, @EntityName, @EntityId, @MeetingId, @ActorUserId
    FROM @Wanted AS w
    WHERE NOT EXISTS (SELECT 1 FROM app.Mention AS m
                      WHERE m.EntityName = @EntityName AND m.EntityId = @EntityId
                        AND m.StakeholderId = w.StakeholderId AND m.IsDeleted = 0);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'SetMentions', @EntityName, CAST(@EntityId AS NVARCHAR(64)), @ProjectId, CONCAT(@EntityName, N' #', @EntityId), @Before,
            (SELECT StakeholderId FROM app.Mention
             WHERE EntityName = @EntityName AND EntityId = @EntityId AND IsDeleted = 0
             ORDER BY StakeholderId
             FOR JSON PATH));

    COMMIT;

    SELECT @ProjectId AS ProjectId,
           (SELECT COUNT(*) FROM app.Mention
            WHERE EntityName = @EntityName AND EntityId = @EntityId AND IsDeleted = 0) AS MentionCount;
END;
GO
