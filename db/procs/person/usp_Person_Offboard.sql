-- usp_Person_Offboard — someone leaves, in one transaction (ADR-0083):
--   1. their open work is handed on per project: @Reassignments is a JSON array
--      [{"projectId":n,"replacementPersonId":n|null}] (projectId null = the shared space); null,
--      or a project left out, leaves that work with nobody. Where the work points at a project's
--      stakeholders, the replacement is made a stakeholder of that project if they are not one;
--   2. the assignment index follows each record it touched;
--   3. their project memberships are retired and their per-person permission overrides removed;
--   4. the person is marked inactive, and with @DeactivateUser = 1 their account is deactivated
--      through dbo.usp_User_Deactivate, which also ends its sessions.
-- Work already done is left as it was: it is history, not something to hand on.
-- Admin only (THROW 50003), never oneself (50004). THROW 50001, 50002 (stale @RowVer), 50004.
-- Audit rows: one per record handed on, per stakeholder row made, per membership retired, per
-- project whose overrides went, and one (Offboard) on the person.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_Offboard
    @ActorUserId    INT,
    @PersonId       INT,
    @Reassignments  NVARCHAR(MAX) = NULL,
    @DeactivateUser BIT = 0,
    @RowVer         BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can offboard people', 1;

    SET @Reassignments = ISNULL(NULLIF(LTRIM(RTRIM(@Reassignments)), N''), N'[]');
    IF ISJSON(@Reassignments) = 0 OR LEFT(@Reassignments, 1) <> N'['
        THROW 50004, N'VALIDATION:Reassignments must be a JSON array', 1;

    DECLARE @Plan TABLE (ProjectId INT NULL, ReplacementPersonId INT NULL);
    INSERT INTO @Plan (ProjectId, ReplacementPersonId)
    SELECT j.projectId, j.replacementPersonId
    FROM OPENJSON(@Reassignments)
         WITH (projectId INT '$.projectId', replacementPersonId INT '$.replacementPersonId') AS j;

    IF EXISTS (SELECT 1 FROM @Plan GROUP BY ISNULL(ProjectId, 0) HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:Choose one replacement per project', 1;
    IF EXISTS (SELECT 1 FROM @Plan WHERE ReplacementPersonId = @PersonId)
        THROW 50004, N'VALIDATION:Choose someone else to take over the work', 1;

    BEGIN TRAN;

    DECLARE @UserId INT, @Name NVARCHAR(200), @Found BIT = 0;
    SELECT @UserId = UserId, @Name = DisplayName, @Found = 1
    FROM app.Person WITH (UPDLOCK, HOLDLOCK) WHERE PersonId = @PersonId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Person not found', 1;
    IF @UserId = @ActorUserId
        THROW 50004, N'VALIDATION:You cannot offboard yourself', 1;
    IF EXISTS (SELECT 1 FROM @Plan AS r
               WHERE r.ReplacementPersonId IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM app.Person AS p
                                 WHERE p.PersonId = r.ReplacementPersonId AND p.IsDeleted = 0 AND p.IsActive = 1))
        THROW 50004, N'VALIDATION:Choose an active person to take over the work', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();
    DECLARE @Before NVARCHAR(MAX) =
        (SELECT PersonId, DisplayName, UserId, IsActive FROM app.Person WHERE PersonId = @PersonId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    UPDATE app.Person
    SET IsActive = 0, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    WHERE PersonId = @PersonId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This person was changed by someone else. Open them again', 1;

    -- 1. Open work, and who takes it in each project.
    DECLARE @Work TABLE (
        EntityName               NVARCHAR(100) NOT NULL,
        EntityId                 INT           NOT NULL,
        ProjectId                INT           NULL,
        WorkTitle                NVARCHAR(300) NOT NULL,
        ReplacementPersonId      INT           NULL,
        ReplacementUserId        INT           NULL,
        SourceStakeholderId      INT           NULL,
        ReplacementStakeholderId INT           NULL,
        PRIMARY KEY (EntityName, EntityId)
    );
    INSERT INTO @Work (EntityName, EntityId, ProjectId, WorkTitle, ReplacementPersonId)
    SELECT a.EntityName, a.EntityId, a.ProjectId, a.WorkTitle, r.ReplacementPersonId
    FROM app.Assignment AS a WITH (UPDLOCK, HOLDLOCK)
    LEFT JOIN @Plan AS r ON ISNULL(r.ProjectId, 0) = ISNULL(a.ProjectId, 0)
    WHERE a.PersonId = @PersonId AND a.IsDeleted = 0 AND a.[Status] <> N'Done';

    UPDATE w SET ReplacementUserId = p.UserId
    FROM @Work AS w JOIN app.Person AS p ON p.PersonId = w.ReplacementPersonId;

    UPDATE w SET SourceStakeholderId = s.StakeholderId
    FROM @Work AS w
    JOIN app.Stakeholder AS s ON s.ProjectId = w.ProjectId AND s.PersonId = @PersonId AND s.IsDeleted = 0;

    DECLARE @NewStakeholders TABLE (StakeholderId INT NOT NULL, ProjectId INT NOT NULL, FirstName NVARCHAR(255) NOT NULL);
    INSERT INTO app.Stakeholder (ProjectId, FirstName, EmailAddress, PersonId, CreatedBy)
    OUTPUT inserted.StakeholderId, inserted.ProjectId, inserted.FirstName INTO @NewStakeholders
    SELECT DISTINCT w.ProjectId, LEFT(p.DisplayName, 255), LEFT(p.Email, 255), p.PersonId, @ActorUserId
    FROM @Work AS w
    JOIN app.Person AS p ON p.PersonId = w.ReplacementPersonId
    WHERE w.SourceStakeholderId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM app.Stakeholder AS s WITH (UPDLOCK, HOLDLOCK)
                      WHERE s.ProjectId = w.ProjectId AND s.PersonId = p.PersonId AND s.IsDeleted = 0);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
    SELECT @ActorUserId, N'Create', N'app.Stakeholder', CAST(n.StakeholderId AS NVARCHAR(64)), n.ProjectId, n.FirstName,
           (SELECT n.StakeholderId, n.ProjectId, n.FirstName FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @NewStakeholders AS n;

    UPDATE w SET ReplacementStakeholderId = s.StakeholderId
    FROM @Work AS w
    JOIN app.Stakeholder AS s ON s.ProjectId = w.ProjectId AND s.PersonId = w.ReplacementPersonId AND s.IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, N'Reassign', w.EntityName, CAST(w.EntityId AS NVARCHAR(64)), w.ProjectId, LEFT(w.WorkTitle, 255),
           (SELECT @PersonId AS PersonId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           (SELECT w.ReplacementPersonId AS PersonId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM @Work AS w;

    -- Registers that name a person, or an account, directly.
    UPDATE x SET OwnerPersonId = w.ReplacementPersonId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.RiskIssue AS x JOIN @Work AS w ON w.EntityName = N'app.RiskIssue' AND w.EntityId = x.RiskIssueId
    WHERE x.OwnerPersonId = @PersonId;
    UPDATE x SET AssigneePersonId = w.ReplacementPersonId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.TodoItem AS x JOIN @Work AS w ON w.EntityName = N'app.TodoItem' AND w.EntityId = x.TodoItemId
    WHERE x.AssigneePersonId = @PersonId;
    UPDATE x SET AssignedToPersonId = w.ReplacementPersonId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.DailyActivity AS x JOIN @Work AS w ON w.EntityName = N'app.DailyActivity' AND w.EntityId = x.DailyActivityId
    WHERE x.AssignedToPersonId = @PersonId;
    UPDATE x SET AssignedToPersonId = w.ReplacementPersonId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.QuestionAnswer AS x JOIN @Work AS w ON w.EntityName = N'app.QuestionAnswer' AND w.EntityId = x.QuestionAnswerId
    WHERE x.AssignedToPersonId = @PersonId;
    UPDATE x SET AssigneeUserId = w.ReplacementUserId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.BoardCard AS x JOIN @Work AS w ON w.EntityName = N'app.BoardCard' AND w.EntityId = x.BoardCardId
    WHERE x.AssigneeUserId = @UserId;

    UPDATE x SET OwnerPersonId = w.ReplacementPersonId,
                 AssignedOwner = (SELECT DisplayName FROM app.Person WHERE PersonId = w.ReplacementPersonId),
                 UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.FollowOnAction AS x JOIN @Work AS w ON w.EntityName = N'app.FollowOnAction' AND w.EntityId = x.FollowOnActionId
    WHERE x.OwnerPersonId = @PersonId;
    UPDATE x SET ActionOwnerPersonId = w.ReplacementPersonId,
                 ActionOwner = (SELECT DisplayName FROM app.Person WHERE PersonId = w.ReplacementPersonId),
                 UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.Lesson AS x JOIN @Work AS w ON w.EntityName = N'app.Lesson' AND w.EntityId = x.LessonId
    WHERE x.ActionOwnerPersonId = @PersonId;
    UPDATE x SET OwnerPersonId = w.ReplacementPersonId,
                 [Owner] = (SELECT DisplayName FROM app.Person WHERE PersonId = w.ReplacementPersonId),
                 UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.ParkingLotItem AS x JOIN @Work AS w ON w.EntityName = N'app.ParkingLotItem' AND w.EntityId = x.ParkingLotItemId
    WHERE x.OwnerPersonId = @PersonId;
    UPDATE x SET AssigneePersonId = w.ReplacementPersonId,
                 AssigneeOther = (SELECT DisplayName FROM app.Person WHERE PersonId = w.ReplacementPersonId),
                 UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.MeetingActionItem AS x JOIN @Work AS w ON w.EntityName = N'app.MeetingActionItem' AND w.EntityId = x.MeetingActionItemId
    WHERE x.AssigneePersonId = @PersonId;

    -- Registers that name a stakeholder of the project.
    UPDATE x SET AssignedToStakeholderId = w.ReplacementStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.MeetingActionItem AS x JOIN @Work AS w ON w.EntityName = N'app.MeetingActionItem' AND w.EntityId = x.MeetingActionItemId
    WHERE x.AssignedToStakeholderId = w.SourceStakeholderId;
    UPDATE x SET AssignedToStakeholderId = w.ReplacementStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.MeetingActionFollowUp AS x JOIN @Work AS w ON w.EntityName = N'app.MeetingActionFollowUp' AND w.EntityId = x.MeetingActionFollowUpId
    WHERE x.AssignedToStakeholderId = w.SourceStakeholderId;
    UPDATE x SET AssigneeStakeholderId = w.ReplacementStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.ChecklistItem AS x JOIN @Work AS w ON w.EntityName = N'app.ChecklistItem' AND w.EntityId = x.ChecklistItemId
    WHERE x.AssigneeStakeholderId = w.SourceStakeholderId;
    UPDATE x SET OwnerStakeholderId = w.ReplacementStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.Requirement AS x JOIN @Work AS w ON w.EntityName = N'app.Requirement' AND w.EntityId = x.RequirementId
    WHERE x.OwnerStakeholderId = w.SourceStakeholderId;
    UPDATE x SET OwnerStakeholderId = w.ReplacementStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.Decision AS x JOIN @Work AS w ON w.EntityName = N'app.Decision' AND w.EntityId = x.DecisionId
    WHERE x.OwnerStakeholderId = w.SourceStakeholderId;
    UPDATE x SET StakeholderId = w.ReplacementStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.ParkingLotItem AS x JOIN @Work AS w ON w.EntityName = N'app.ParkingLotItem' AND w.EntityId = x.ParkingLotItemId
    WHERE x.StakeholderId = w.SourceStakeholderId;

    DELETE kda
    FROM app.KeyDeliverableAssignee AS kda
    JOIN @Work AS w ON w.EntityName = N'app.KeyDeliverable' AND w.EntityId = kda.KeyDeliverableId
    WHERE kda.StakeholderId = w.SourceStakeholderId
      AND (w.ReplacementStakeholderId IS NULL
           OR EXISTS (SELECT 1 FROM app.KeyDeliverableAssignee AS o
                      WHERE o.KeyDeliverableId = kda.KeyDeliverableId AND o.StakeholderId = w.ReplacementStakeholderId));
    UPDATE kda SET StakeholderId = w.ReplacementStakeholderId
    FROM app.KeyDeliverableAssignee AS kda
    JOIN @Work AS w ON w.EntityName = N'app.KeyDeliverable' AND w.EntityId = kda.KeyDeliverableId
    WHERE kda.StakeholderId = w.SourceStakeholderId;

    -- 2. The index follows every record handed on.
    DECLARE @EntityName NVARCHAR(100), @EntityId INT;
    DECLARE handed CURSOR LOCAL FAST_FORWARD FOR SELECT EntityName, EntityId FROM @Work;
    OPEN handed;
    FETCH NEXT FROM handed INTO @EntityName, @EntityId;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        EXEC internal.usp_Assignment_SyncRecord
             @ActorUserId = @ActorUserId, @EntityName = @EntityName, @EntityId = @EntityId;
        FETCH NEXT FROM handed INTO @EntityName, @EntityId;
    END;
    CLOSE handed;
    DEALLOCATE handed;

    -- 3. Memberships and per-person overrides.
    DECLARE @Retired TABLE (ProjectAssigneeId INT NOT NULL, ProjectId INT NOT NULL, PersonName NVARCHAR(255) NULL);
    UPDATE pa SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    OUTPUT inserted.ProjectAssigneeId, inserted.ProjectId, inserted.PersonName INTO @Retired
    FROM app.ProjectAssignee AS pa
    WHERE pa.IsDeleted = 0
      AND (pa.PersonId = @PersonId OR (@UserId IS NOT NULL AND pa.UserId = @UserId));

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.ProjectAssignee', CAST(r.ProjectAssigneeId AS NVARCHAR(64)), r.ProjectId,
           LEFT(r.PersonName, 255),
           (SELECT r.ProjectAssigneeId, r.ProjectId, @PersonId AS PersonId, @UserId AS UserId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM @Retired AS r;

    DECLARE @Overrides TABLE (ProjectId INT NOT NULL, [Module] NVARCHAR(50) NOT NULL, Verb VARCHAR(10) NOT NULL, Allowed BIT NOT NULL);
    DELETE o
    OUTPUT deleted.ProjectId, deleted.[Module], deleted.Verb, deleted.Allowed INTO @Overrides
    FROM app.ProjectPermissionOverride AS o
    WHERE @UserId IS NOT NULL AND o.UserId = @UserId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.ProjectPermissionOverride', CONCAT(g.ProjectId, N':', @UserId), g.ProjectId,
           @Name,
           (SELECT o.[Module], o.Verb, o.Allowed FROM @Overrides AS o WHERE o.ProjectId = g.ProjectId FOR JSON PATH)
    FROM (SELECT DISTINCT ProjectId FROM @Overrides) AS g;

    -- 4. The account.
    IF ISNULL(@DeactivateUser, 0) = 1 AND @UserId IS NOT NULL
       AND EXISTS (SELECT 1 FROM auth.[User] WHERE UserId = @UserId AND IsActive = 1 AND IsDeleted = 0)
    BEGIN
        DECLARE @UserRowVer BIGINT =
            (SELECT CAST(RowVer AS BIGINT) FROM auth.[User] WITH (UPDLOCK, HOLDLOCK) WHERE UserId = @UserId);
        EXEC dbo.usp_User_Deactivate @UserId = @UserId, @RowVer = @UserRowVer, @ActorUserId = @ActorUserId;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Offboard', N'app.Person', CAST(@PersonId AS NVARCHAR(64)), @Name, @Before,
            (SELECT PersonId, DisplayName, UserId, IsActive,
                    (SELECT COUNT(*) FROM @Work) AS HandedOn,
                    (SELECT COUNT(*) FROM @Retired) AS MembershipsRetired,
                    ISNULL(@DeactivateUser, 0) AS AccountDeactivated
             FROM app.Person WHERE PersonId = @PersonId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    SELECT PersonId, CAST(RowVer AS BIGINT) AS RowVer FROM app.Person WHERE PersonId = @PersonId;
END;
GO
