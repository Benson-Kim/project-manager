-- usp_ProjectCalendarFeed_Create — keep a new calendar subscription link for the actor (ADR-0091).
-- The caller makes the link's secret and passes only its SHA-256 hash (@TokenHash, 32 bytes); the
-- secret itself never reaches the database.
-- Access: Viewer on the project (the feed shows what the actor may read there).
-- At most 10 live links per user: the user row is locked while they are counted, so two saves
--   at once cannot both pass the count.
-- @TimeZone is the maker's own zone: the link is read with nobody signed in.
-- Answers with the new link's row (as usp_ProjectCalendarFeed_List). Audited without the hash.
-- THROW 50004 VALIDATION (bad hash, long label, limit reached), 50005 DUPLICATE (hash in use).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectCalendarFeed_Create
    @ActorUserId INT,
    @ProjectId   INT,
    @TokenHash   BINARY(32),
    @Label       NVARCHAR(100) = NULL,
    @TimeZone    NVARCHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @TokenHash IS NULL OR DATALENGTH(@TokenHash) <> 32
        THROW 50004, N'VALIDATION:The link could not be made', 1;
    IF @TimeZone IS NOT NULL AND (LEN(@TimeZone) = 0 OR @TimeZone LIKE N'%[^-A-Za-z0-9_+/]%')
        THROW 50004, N'VALIDATION:The time zone is not recognised', 1;
    SET @Label = NULLIF(LTRIM(RTRIM(@Label)), N'');

    BEGIN TRAN;

    DECLARE @ProjectName NVARCHAR(255);
    SELECT @ProjectName = NULLIF(LEFT(LTRIM(RTRIM(ProjectName)), 255), N'')
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @AllowProjectless = 0;

    DECLARE @LockedUser INT;
    SELECT @LockedUser = UserId
    FROM auth.[User] WITH (UPDLOCK, HOLDLOCK)
    WHERE UserId = @ActorUserId;

    DECLARE @Live INT =
        (SELECT COUNT(*) FROM app.ProjectCalendarFeedToken WHERE UserId = @ActorUserId AND RevokedAtUtc IS NULL);
    IF @Live >= 10
        THROW 50004, N'VALIDATION:You already have 10 calendar links. Remove one to make another', 1;

    IF EXISTS (SELECT 1 FROM app.ProjectCalendarFeedToken WITH (UPDLOCK, HOLDLOCK) WHERE TokenHash = @TokenHash)
        THROW 50005, N'DUPLICATE:The link could not be made. Try again', 1;

    INSERT INTO app.ProjectCalendarFeedToken (UserId, ProjectId, TokenHash, Label, TimeZone)
    VALUES (@ActorUserId, @ProjectId, @TokenHash, @Label, @TimeZone);
    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.ProjectCalendarFeedToken', CAST(@Id AS NVARCHAR(64)),
            COALESCE(@Label, @ProjectName),
            (SELECT @Id AS CalendarFeedTokenId, @ProjectId AS ProjectId, @Label AS Label
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    SELECT t.CalendarFeedTokenId,
           t.ProjectId,
           p.ProjectName,
           t.Label,
           t.CreatedAtUtc,
           t.LastUsedAtUtc
    FROM app.ProjectCalendarFeedToken AS t
    JOIN app.Project AS p ON p.ProjectId = t.ProjectId
    WHERE t.CalendarFeedTokenId = @Id;
END;
GO
