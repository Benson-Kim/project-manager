-- usp_Stakeholder_Delete — soft delete with atomic rowversion concurrency + actor scope + in-transaction audit.
-- RowVer is included in the UPDATE predicate to eliminate the TOCTOU race (same fix as Update).
-- Row-level access: the actor needs Manager on the row's project (dbo.usp_Project_AssertAccess,
--   ADR-0021; FORBIDDEN_ROW 50003). Admins hold Manager everywhere.
-- Open work (dbo.ufn_Stakeholder_Usage, ADR-0083) is never left pointing at a removed person:
--   * with @ReassignToStakeholderId, a live stakeholder of the same project, that work moves to
--     them first, and the assignment index follows;
--   * without one, a stakeholder who still holds open work is refused (THROW 50004), so the
--     caller can ask who takes it over.
--   Work already done keeps naming the stakeholder it was done by.
-- Entity app.Stakeholder (source: tblStakeholders). Module: stakeholders (#6).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Stakeholder_Delete
    @StakeholderId INT,
    @RowVer BIGINT,
    @ActorUserId INT,
    @ReassignToStakeholderId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT, @DisplayName NVARCHAR(255);
    SELECT @RowProjectId = ProjectId,
           @DisplayName = NULLIF(LEFT(LTRIM(RTRIM(CONCAT(ISNULL([FirstName], N''), N' ', ISNULL([LastName], N'')))), 255), N'')
    FROM app.Stakeholder WHERE StakeholderId = @StakeholderId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Stakeholder not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'stakeholders:delete', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @ProjectLock INT;
    SELECT @ProjectLock = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;

    IF @ReassignToStakeholderId IS NOT NULL
       AND (@ReassignToStakeholderId = @StakeholderId
            OR NOT EXISTS (SELECT 1 FROM app.Stakeholder WITH (UPDLOCK, HOLDLOCK)
                           WHERE StakeholderId = @ReassignToStakeholderId
                             AND ProjectId = @RowProjectId AND IsDeleted = 0))
        THROW 50004, N'VALIDATION:Choose another stakeholder of this project to take over the work', 1;

    DECLARE @Held INT = (SELECT ISNULL(SUM(UsageCount), 0) FROM dbo.ufn_Stakeholder_Usage(@StakeholderId));
    IF @Held > 0 AND @ReassignToStakeholderId IS NULL
        THROW 50004, N'VALIDATION:This stakeholder still holds open work. Choose who takes it over', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT StakeholderId, [ProjectId], [FirstName], [LastName], [DepartmentOrganization], [ProjectRole], [RoleDescription], [PhoneNumber], [PhoneExt], [Mobile], [EmailAddress], [PhysicalLocation], [OrgTitle], [CommunicationPreference], [EngagementLevel], [AdditionalNotes], PersonId
         FROM app.Stakeholder WHERE StakeholderId = @StakeholderId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    IF @Held > 0
    BEGIN
        DECLARE @Open TABLE (EntityName NVARCHAR(100) NOT NULL, EntityId INT NOT NULL, PRIMARY KEY (EntityName, EntityId));
        INSERT INTO @Open (EntityName, EntityId)
        SELECT DISTINCT src.EntityName, src.EntityId
        FROM dbo.ufn_Assignment_Source(NULL, NULL, @RowProjectId) AS src
        WHERE src.StakeholderId = @StakeholderId AND src.[Status] <> N'Done';

        DECLARE @Now DATETIME2 = SYSUTCDATETIME();

        UPDATE x SET AssignedToStakeholderId = @ReassignToStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        FROM app.MeetingActionItem AS x JOIN @Open AS o ON o.EntityName = N'app.MeetingActionItem' AND o.EntityId = x.MeetingActionItemId
        WHERE x.AssignedToStakeholderId = @StakeholderId;
        UPDATE x SET AssignedToStakeholderId = @ReassignToStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        FROM app.MeetingActionFollowUp AS x JOIN @Open AS o ON o.EntityName = N'app.MeetingActionFollowUp' AND o.EntityId = x.MeetingActionFollowUpId
        WHERE x.AssignedToStakeholderId = @StakeholderId;
        UPDATE x SET AssigneeStakeholderId = @ReassignToStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        FROM app.ChecklistItem AS x JOIN @Open AS o ON o.EntityName = N'app.ChecklistItem' AND o.EntityId = x.ChecklistItemId
        WHERE x.AssigneeStakeholderId = @StakeholderId;
        UPDATE x SET OwnerStakeholderId = @ReassignToStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        FROM app.Requirement AS x JOIN @Open AS o ON o.EntityName = N'app.Requirement' AND o.EntityId = x.RequirementId
        WHERE x.OwnerStakeholderId = @StakeholderId;
        UPDATE x SET OwnerStakeholderId = @ReassignToStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        FROM app.Decision AS x JOIN @Open AS o ON o.EntityName = N'app.Decision' AND o.EntityId = x.DecisionId
        WHERE x.OwnerStakeholderId = @StakeholderId;
        UPDATE x SET StakeholderId = @ReassignToStakeholderId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        FROM app.ParkingLotItem AS x JOIN @Open AS o ON o.EntityName = N'app.ParkingLotItem' AND o.EntityId = x.ParkingLotItemId
        WHERE x.StakeholderId = @StakeholderId;

        DELETE kda
        FROM app.KeyDeliverableAssignee AS kda
        JOIN @Open AS o ON o.EntityName = N'app.KeyDeliverable' AND o.EntityId = kda.KeyDeliverableId
        WHERE kda.StakeholderId = @StakeholderId
          AND EXISTS (SELECT 1 FROM app.KeyDeliverableAssignee AS t
                      WHERE t.KeyDeliverableId = kda.KeyDeliverableId AND t.StakeholderId = @ReassignToStakeholderId);
        UPDATE kda SET StakeholderId = @ReassignToStakeholderId
        FROM app.KeyDeliverableAssignee AS kda
        JOIN @Open AS o ON o.EntityName = N'app.KeyDeliverable' AND o.EntityId = kda.KeyDeliverableId
        WHERE kda.StakeholderId = @StakeholderId;

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        SELECT @ActorUserId, @RowProjectId, N'Reassign', o.EntityName, CAST(o.EntityId AS NVARCHAR(64)), @DisplayName,
               (SELECT @StakeholderId AS StakeholderId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
               (SELECT @ReassignToStakeholderId AS StakeholderId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
        FROM @Open AS o;
    END;

    -- Atomic soft-delete: RowVer in the WHERE predicate eliminates the TOCTOU window.
    UPDATE app.Stakeholder SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE StakeholderId = @StakeholderId
      AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Stakeholder was modified by someone else', 1;

    DELETE FROM app.ResponsibilityAssignment
    WHERE StakeholderId = @StakeholderId;

    DELETE FROM app.ResponsibilityMember
    WHERE StakeholderId = @StakeholderId;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @RowProjectId, N'Delete', N'app.Stakeholder', CAST(@StakeholderId AS NVARCHAR(64)), @DisplayName, @Before);

    EXEC internal.usp_Assignment_SyncProject @ActorUserId = @ActorUserId, @ProjectId = @RowProjectId;

    COMMIT;
END;
GO
