-- usp_ProjectPermission_Set — replaces one person's permission overrides in one project (ADR-0024),
-- from the team's cog. @OverridesJson lists only the differences from their access level, e.g.
--   [{"module": "financials", "verb": "read", "allowed": false},
--    {"module": "parking-lot", "verb": "create", "allowed": true}]
--   * module: an overridable section (the list below = OVERRIDABLE_MODULES in src/lib/auth/rbac.ts;
--     the charter, team, project-audit and recycle-bin never take overrides);
--     verb: read, create, update or delete.
--   * Denying 'read' on a section prevents any 'allow' override on create/update/delete of that section.
-- @AccessLevel (optional, ADR-0099): the person's new level (auth.AccessLevel), given to every title
-- they hold here in the same transaction, so a role preset's level and overrides are saved together
-- or not at all. Left out, no title is touched.
-- Rules (each failure is VALIDATION 50004 unless noted):
--   * Manager on the project (FORBIDDEN_ROW 50003) — the people who manage the team.
--   * @UserId must be a live team member linked to that account.
--   * A non-Admin can't change their own overrides (no one widens or locks their own access).
--   * Each section and verb at most once.
-- Writes one audit row (EntityName app.ProjectPermissionOverride, ProjectId, EntityId '<ProjectId>:<UserId>'),
-- and the team's own (app.ProjectAssignee, as dbo.usp_ProjectAssignee_Set writes it) when a level changed.
-- Returns the person's overrides as saved (shape of dbo.usp_ProjectPermission_List).
-- Entity app.ProjectPermissionOverride. Module: projects (team permissions).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectPermission_Set
    @ProjectId     INT,
    @UserId        INT,
    @OverridesJson NVARCHAR(MAX),
    @ActorUserId   INT,
    @IpAddress     NVARCHAR(45) = NULL,
    @AccessLevel   NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @OverridesJson IS NULL OR ISJSON(@OverridesJson) <> 1 OR LEFT(LTRIM(@OverridesJson), 1) <> N'['
        THROW 50004, N'VALIDATION:Overrides must be a JSON array', 1;

    DECLARE @Raw TABLE ([Module] NVARCHAR(50) NULL, Verb NVARCHAR(10) NULL, AllowedRaw NVARCHAR(50) NULL);
    INSERT INTO @Raw ([Module], Verb, AllowedRaw)
    SELECT j.[module], j.verb, j.allowed
    FROM OPENJSON(@OverridesJson)
         WITH ([module] NVARCHAR(50) '$.module', verb NVARCHAR(10) '$.verb', allowed NVARCHAR(50) '$.allowed') j;

    IF EXISTS (SELECT 1 FROM @Raw
               WHERE AllowedRaw IS NULL
                  OR LOWER(LTRIM(RTRIM(AllowedRaw))) NOT IN (N'true', N'false', N'1', N'0'))
        THROW 50004, N'VALIDATION:Each override needs a section, an action and allow or deny', 1;

    DECLARE @In TABLE ([Module] NVARCHAR(50) NULL, Verb NVARCHAR(10) NULL, Allowed BIT NULL);
    INSERT INTO @In ([Module], Verb, Allowed)
    SELECT [Module], Verb,
           CASE WHEN LOWER(LTRIM(RTRIM(AllowedRaw))) IN (N'true', N'1') THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END
    FROM @Raw;

    IF EXISTS (SELECT 1 FROM @In
               WHERE Allowed IS NULL
                  OR Verb IS NULL OR Verb NOT IN (N'read', N'create', N'update', N'delete')
                  OR [Module] IS NULL
                  OR [Module] NOT IN (N'assumptions-constraints', N'boards', N'bpmn', N'checklists', N'cross-links', N'daily-activities', N'decisions', N'financial-tax-invoices',
                                      N'financials', N'governance',
                                      N'key-deliverables', N'keywords', N'meetings', N'notes', N'objectives', N'page-notes', N'parking-lot',
                                      N'questions-answers', N'requirements', N'risks-issues', N'stakeholders', N'suppliers',
                                      N'todo-alerts', N'todo-items', N'whiteboard'))
        THROW 50004, N'VALIDATION:Each override needs a section, an action and allow or deny', 1;
    IF EXISTS (SELECT 1 FROM @In GROUP BY [Module], Verb HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:Each section and action can be set only once', 1;
    IF EXISTS (
        SELECT 1 FROM @In r
        JOIN @In w ON w.[Module] = r.[Module]
        WHERE r.Verb = N'read' AND r.Allowed = 0
          AND w.Verb IN (N'create', N'update', N'delete') AND w.Allowed = 1
    )
        THROW 50004, N'VALIDATION:Cannot grant write access on a section where read is denied', 1;

    IF @AccessLevel IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM auth.AccessLevel WHERE Name = @AccessLevel)
        THROW 50004, N'VALIDATION:Each team member needs a valid access level', 1;

    BEGIN TRAN;

    DECLARE @ProjectName NVARCHAR(255);
    SELECT @ProjectName = ProjectName
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @ProjectName IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    DECLARE @TargetName NVARCHAR(255);
    SELECT TOP (1) @TargetName = PersonName
    FROM app.ProjectAssignee WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND UserId = @UserId AND IsDeleted = 0;
    IF @TargetName IS NULL
        THROW 50004, N'VALIDATION:Only team members with an account can have permissions here', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole <> N'Admin' AND @UserId = @ActorUserId
        THROW 50004, N'VALIDATION:You can''t change your own permissions', 1;
    DECLARE @Before NVARCHAR(MAX) =
        (SELECT [Module], Verb, Allowed FROM app.ProjectPermissionOverride
         WHERE ProjectId = @ProjectId AND UserId = @UserId ORDER BY [Module], Verb FOR JSON PATH);

    DELETE FROM app.ProjectPermissionOverride WHERE ProjectId = @ProjectId AND UserId = @UserId;

    INSERT INTO app.ProjectPermissionOverride (ProjectId, UserId, [Module], Verb, Allowed, CreatedBy)
    SELECT @ProjectId, @UserId, i.[Module], i.Verb, i.Allowed, @ActorUserId
    FROM @In i;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'Set', N'app.ProjectPermissionOverride',
            CONCAT(@ProjectId, N':', @UserId), @ProjectId, LEFT(@TargetName, 255), @Before,
            (SELECT [Module], Verb, Allowed FROM app.ProjectPermissionOverride
             WHERE ProjectId = @ProjectId AND UserId = @UserId ORDER BY [Module], Verb FOR JSON PATH),
            @IpAddress);

    IF @AccessLevel IS NOT NULL
       AND EXISTS (SELECT 1 FROM app.ProjectAssignee
                   WHERE ProjectId = @ProjectId AND UserId = @UserId AND IsDeleted = 0
                     AND AccessLevel <> @AccessLevel)
    BEGIN
        DECLARE @TeamBefore NVARCHAR(MAX) =
            (SELECT ProjectAssigneeId, [Role], PersonName, UserId, AccessLevel, IsExternal, PersonId
             FROM app.ProjectAssignee WHERE ProjectId = @ProjectId AND IsDeleted = 0
             FOR JSON PATH);

        UPDATE app.ProjectAssignee
        SET AccessLevel = @AccessLevel, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
        WHERE ProjectId = @ProjectId AND UserId = @UserId AND IsDeleted = 0
          AND AccessLevel <> @AccessLevel;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson, IpAddress)
        VALUES (@ActorUserId, N'Set', N'app.ProjectAssignee', CAST(@ProjectId AS NVARCHAR(64)),
                @ProjectId, LEFT(@ProjectName, 255), @TeamBefore,
                (SELECT ProjectAssigneeId, [Role], PersonName, UserId, AccessLevel, IsExternal, PersonId
                 FROM app.ProjectAssignee WHERE ProjectId = @ProjectId AND IsDeleted = 0
                 FOR JSON PATH),
                @IpAddress);
    END;

    COMMIT;

    SELECT UserId, [Module], Verb, Allowed
    FROM app.ProjectPermissionOverride
    WHERE ProjectId = @ProjectId AND UserId = @UserId
    ORDER BY [Module], Verb;
END;
GO
