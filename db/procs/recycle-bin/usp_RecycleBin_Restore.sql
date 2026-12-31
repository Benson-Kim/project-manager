-- usp_RecycleBin_Restore — Manager-gated atomic restore of one soft-deleted project entity
-- (plus +/-2s cascade-deleted children for cascading parents).
-- Enforces Manager access under an app.Project UPDLOCK/HOLDLOCK transaction (no @Permission override
-- bypass), blocks deleted parents (50004), handles unique/active-sprint/chair/quota traps, audits
-- Action = N'Restore' with ProjectId and EntityDisplayName, and returns (EntityName, EntityId, DisplayName).
-- An external member cannot restore an Internal item or anything inside an Internal meeting or note
-- (50001, as if it were not there). A restored deliverable rolls its parents up again, and the
-- assignment index (ADR-0083) follows whatever came back.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RecycleBin_Restore
    @ProjectId       INT,
    @EntityName      NVARCHAR(128),
    @EntityId        INT,
    @ActorUserId     INT,
    @CollisionPolicy VARCHAR(16) = 'refuse',
    @QuotaBytes      BIGINT      = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @CollisionPolicy = ISNULL(LOWER(NULLIF(LTRIM(RTRIM(@CollisionPolicy)), '')), 'refuse');
    IF @CollisionPolicy NOT IN ('refuse', 'rename')
        THROW 50004, N'VALIDATION:CollisionPolicy must be refuse or rename', 1;

    SET @EntityName = NULLIF(LTRIM(RTRIM(@EntityName)), N'');
    IF @EntityName IS NULL
        THROW 50004, N'VALIDATION:EntityName is required', 1;
    IF @EntityName NOT LIKE N'app.%'
        SET @EntityName = N'app.' + @EntityName;

    IF @EntityId IS NULL OR @EntityId <= 0
        THROW 50004, N'VALIDATION:EntityId must be positive', 1;

    BEGIN TRAN;

    DECLARE @ProjectLock INT;
    SELECT @ProjectLock = ProjectId
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @ProjectLock IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @AllowProjectless = 0;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();
    DECLARE @DeletedAtUtc DATETIME2 = NULL;
    DECLARE @FromUtc DATETIME2 = NULL;
    DECLARE @ToUtc DATETIME2 = NULL;
    DECLARE @DisplayName NVARCHAR(255) = NULL;
    DECLARE @AfterJson NVARCHAR(MAX) = NULL;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @Scope VARCHAR(10) = CASE @EntityName
        WHEN N'app.KeyDeliverable' THEN
            (SELECT VisibilityScope FROM app.KeyDeliverable WHERE KeyDeliverableId = @EntityId AND ProjectId = @ProjectId)
        WHEN N'app.RiskIssue' THEN
            (SELECT VisibilityScope FROM app.RiskIssue WHERE RiskIssueId = @EntityId AND ProjectId = @ProjectId)
        WHEN N'app.Meeting' THEN
            (SELECT VisibilityScope FROM app.Meeting WHERE MeetingId = @EntityId AND ProjectId = @ProjectId)
        WHEN N'app.MeetingAgendaItem' THEN
            (SELECT m.VisibilityScope FROM app.MeetingAgendaItem AS ag
             JOIN app.Meeting AS m ON m.MeetingId = ag.MeetingId
             WHERE ag.MeetingAgendaItemId = @EntityId AND m.ProjectId = @ProjectId)
        WHEN N'app.MeetingDiscussionPoint' THEN
            (SELECT m.VisibilityScope FROM app.MeetingDiscussionPoint AS dp
             JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = dp.AgendaItemId
             JOIN app.Meeting AS m ON m.MeetingId = ag.MeetingId
             WHERE dp.MeetingDiscussionPointId = @EntityId AND m.ProjectId = @ProjectId)
        WHEN N'app.MeetingActionItem' THEN
            (SELECT m.VisibilityScope FROM app.MeetingActionItem AS mai
             LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
             LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
             LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
             JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId)
             WHERE mai.MeetingActionItemId = @EntityId AND m.ProjectId = @ProjectId)
        WHEN N'app.MeetingActionFollowUp' THEN
            (SELECT m.VisibilityScope FROM app.MeetingActionFollowUp AS fu
             JOIN app.MeetingActionItem AS mai ON mai.MeetingActionItemId = fu.MeetingActionItemId
             LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
             LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
             LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
             JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId)
             WHERE fu.MeetingActionFollowUpId = @EntityId AND m.ProjectId = @ProjectId)
        WHEN N'app.MeetingParticipant' THEN
            (SELECT m.VisibilityScope FROM app.MeetingParticipant AS mp
             JOIN app.Meeting AS m ON m.MeetingId = mp.MeetingId
             WHERE mp.MeetingParticipantId = @EntityId AND m.ProjectId = @ProjectId)
        WHEN N'app.Note' THEN
            (SELECT VisibilityScope FROM app.Note WHERE NoteId = @EntityId AND ProjectId = @ProjectId)
        WHEN N'app.GovernanceReport' THEN
            (SELECT VisibilityScope FROM app.GovernanceReport WHERE ReportId = @EntityId AND ProjectId = @ProjectId)
        WHEN N'app.NoteSection' THEN
            (SELECT n.VisibilityScope FROM app.NoteSection AS ns
             JOIN app.Note AS n ON n.NoteId = ns.NoteId
             WHERE ns.NoteSectionId = @EntityId AND n.ProjectId = @ProjectId)
        WHEN N'app.NoteTab' THEN
            (SELECT n.VisibilityScope FROM app.NoteTab AS nt
             JOIN app.Note AS n ON n.NoteId = nt.NoteId
             WHERE nt.NoteTabId = @EntityId AND n.ProjectId = @ProjectId)
        WHEN N'app.FileAttachment' THEN
            (SELECT COALESCE(n.VisibilityScope, m.VisibilityScope, kd.VisibilityScope, ri.VisibilityScope)
             FROM app.FileAttachment AS fa
             LEFT JOIN app.NoteFile AS nf ON nf.FileAttachmentId = fa.FileAttachmentId
             LEFT JOIN app.Note AS n ON n.NoteId = nf.NoteId
             LEFT JOIN app.MeetingFile AS mf ON mf.FileAttachmentId = fa.FileAttachmentId
             LEFT JOIN app.Meeting AS m ON m.MeetingId = mf.MeetingId
             LEFT JOIN app.KeyDeliverableFile AS kdf ON kdf.FileAttachmentId = fa.FileAttachmentId
             LEFT JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = kdf.KeyDeliverableId
             LEFT JOIN app.RiskIssueFile AS rif ON rif.FileAttachmentId = fa.FileAttachmentId
             LEFT JOIN app.RiskIssue AS ri ON ri.RiskIssueId = rif.RiskIssueId
             WHERE fa.FileAttachmentId = @EntityId AND fa.ProjectId = @ProjectId)
    END;
    IF NOT EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, @Scope) AS vis
                   WHERE vis.CanSee = 1)
        THROW 50001, N'NOT_FOUND:Deleted item not found', 1;

    -- ---------------------------------------------------------------------
    -- 1. app.KeyDeliverable (+ +/-2s branch children + dependencies)
    -- ---------------------------------------------------------------------
    IF @EntityName = N'app.KeyDeliverable'
    BEGIN
        DECLARE @KdParentId INT, @KdDeleted BIT;
        SELECT @KdParentId = ParentKeyDeliverableId, @KdDeleted = IsDeleted,
               @DeletedAtUtc = DeletedAtUtc,
               @DisplayName = LEFT(LTRIM(RTRIM(KeyRequirement)), 255)
        FROM app.KeyDeliverable WITH (UPDLOCK, HOLDLOCK)
        WHERE KeyDeliverableId = @EntityId AND ProjectId = @ProjectId;
        IF @KdDeleted IS NULL OR @KdDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted deliverable not found', 1;

        IF @KdParentId IS NOT NULL
           AND EXISTS (SELECT 1 FROM app.KeyDeliverable WHERE KeyDeliverableId = @KdParentId AND IsDeleted = 1)
            THROW 50004, N'VALIDATION:Restore parent first before restoring this deliverable', 1;

        UPDATE app.KeyDeliverable
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE KeyDeliverableId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = COALESCE(NULLIF(@DisplayName, N''), N'Key Deliverable #' + CAST(@EntityId AS NVARCHAR(16)));
        SET @AfterJson = (SELECT KeyDeliverableId, ProjectId, ParentKeyDeliverableId, KeyRequirement, IsDeleted
                          FROM app.KeyDeliverable WHERE KeyDeliverableId = @EntityId
                          FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.KeyDeliverable', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName, @AfterJson);

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @KdChildren TABLE (KeyDeliverableId INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            ;WITH branch AS (
                SELECT KeyDeliverableId
                FROM app.KeyDeliverable
                WHERE ParentKeyDeliverableId = @EntityId
                  AND ProjectId = @ProjectId AND IsDeleted = 1
                  AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
                UNION ALL
                SELECT c.KeyDeliverableId
                FROM app.KeyDeliverable AS c
                JOIN branch AS b ON b.KeyDeliverableId = c.ParentKeyDeliverableId
                WHERE c.ProjectId = @ProjectId AND c.IsDeleted = 1
                  AND c.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
            )
            UPDATE kd
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.KeyDeliverableId, LEFT(LTRIM(RTRIM(inserted.KeyRequirement)), 255)
            INTO @KdChildren (KeyDeliverableId, DisplayName)
            FROM app.KeyDeliverable AS kd
            JOIN branch AS b ON b.KeyDeliverableId = kd.KeyDeliverableId;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.KeyDeliverable', CAST(c.KeyDeliverableId AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(c.DisplayName, N''), N'Key Deliverable #' + CAST(c.KeyDeliverableId AS NVARCHAR(16))),
                   (SELECT kd.KeyDeliverableId, kd.ProjectId, kd.ParentKeyDeliverableId, kd.KeyRequirement, kd.IsDeleted
                    FROM app.KeyDeliverable AS kd WHERE kd.KeyDeliverableId = c.KeyDeliverableId
                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @KdChildren AS c;

            DECLARE @KdDeps TABLE (DependencyId INT PRIMARY KEY);
            UPDATE d
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.DependencyId INTO @KdDeps (DependencyId)
            FROM app.KeyDeliverableDependency AS d
            JOIN app.KeyDeliverable AS p ON p.KeyDeliverableId = d.PredecessorId AND p.IsDeleted = 0
            JOIN app.KeyDeliverable AS s ON s.KeyDeliverableId = d.SuccessorId AND s.IsDeleted = 0
            WHERE d.ProjectId = @ProjectId AND d.IsDeleted = 1
              AND d.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND (d.PredecessorId = @EntityId OR d.SuccessorId = @EntityId
                   OR d.PredecessorId IN (SELECT KeyDeliverableId FROM @KdChildren)
                   OR d.SuccessorId IN (SELECT KeyDeliverableId FROM @KdChildren))
              AND NOT EXISTS (
                  SELECT 1 FROM app.KeyDeliverableDependency AS liveD
                  WHERE liveD.PredecessorId = d.PredecessorId AND liveD.SuccessorId = d.SuccessorId
                    AND liveD.IsDeleted = 0
              );

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.KeyDeliverableDependency', CAST(dep.DependencyId AS NVARCHAR(64)),
                   @ProjectId, NULL,
                   (SELECT dd.DependencyId, dd.PredecessorId, dd.SuccessorId, dd.DependencyType, dd.LagDays, dd.IsDeleted
                    FROM app.KeyDeliverableDependency AS dd WHERE dd.DependencyId = dep.DependencyId
                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @KdDeps AS dep;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 2. app.Requirement (+ +/-2s sub-requirements)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Requirement'
    BEGIN
        DECLARE @ReqParentId INT, @ReqDeleted BIT;
        SELECT @ReqParentId = ParentRequirementId, @ReqDeleted = IsDeleted,
               @DeletedAtUtc = DeletedAtUtc,
               @DisplayName = LEFT(CONCAT(RequirementType, N'-', Number, N' ', Requirement), 255)
        FROM app.Requirement WITH (UPDLOCK, HOLDLOCK)
        WHERE RequirementId = @EntityId AND ProjectId = @ProjectId;
        IF @ReqDeleted IS NULL OR @ReqDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted requirement not found', 1;

        IF @ReqParentId IS NOT NULL
           AND EXISTS (SELECT 1 FROM app.Requirement WHERE RequirementId = @ReqParentId AND IsDeleted = 1)
            THROW 50004, N'VALIDATION:Restore parent first before restoring this requirement', 1;

        UPDATE app.Requirement
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE RequirementId = @EntityId AND IsDeleted = 1;

        SET @AfterJson = (SELECT RequirementId, ProjectId, RequirementType, Number, ParentRequirementId, Requirement, IsDeleted
                          FROM app.Requirement WHERE RequirementId = @EntityId
                          FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Requirement', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName, @AfterJson);

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @ReqChildren TABLE (RequirementId INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            ;WITH rbranch AS (
                SELECT RequirementId
                FROM app.Requirement
                WHERE ParentRequirementId = @EntityId
                  AND ProjectId = @ProjectId AND IsDeleted = 1
                  AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
                UNION ALL
                SELECT c.RequirementId
                FROM app.Requirement AS c
                JOIN rbranch AS b ON b.RequirementId = c.ParentRequirementId
                WHERE c.ProjectId = @ProjectId AND c.IsDeleted = 1
                  AND c.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
            )
            UPDATE r
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.RequirementId,
                   LEFT(CONCAT(inserted.RequirementType, N'-', inserted.Number, N' ', inserted.Requirement), 255)
            INTO @ReqChildren (RequirementId, DisplayName)
            FROM app.Requirement AS r
            JOIN rbranch AS b ON b.RequirementId = r.RequirementId;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.Requirement', CAST(c.RequirementId AS NVARCHAR(64)),
                   @ProjectId, c.DisplayName,
                   (SELECT req.RequirementId, req.ProjectId, req.RequirementType, req.Number, req.ParentRequirementId, req.Requirement, req.IsDeleted
                    FROM app.Requirement AS req WHERE req.RequirementId = c.RequirementId
                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @ReqChildren AS c;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 3. app.RiskIssue
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.RiskIssue'
    BEGIN
        SELECT @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM([Description])), 255), N''), N'Risk/Issue #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.RiskIssue WITH (UPDLOCK, HOLDLOCK)
        WHERE RiskIssueId = @EntityId AND ProjectId = @ProjectId AND IsDeleted = 1;
        IF @DisplayName IS NULL
            THROW 50001, N'NOT_FOUND:Deleted risk/issue not found', 1;

        UPDATE app.RiskIssue
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE RiskIssueId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.RiskIssue', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT RiskIssueId, ProjectId, [Description], [Status], VisibilityScope, IsDeleted
                 FROM app.RiskIssue WHERE RiskIssueId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 4. app.Decision
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Decision'
    BEGIN
        SELECT @DisplayName = LEFT(CONCAT(N'DEC-', RIGHT(N'000' + CAST(DecisionNumber AS NVARCHAR(10)), 3), N' ', Title), 255)
        FROM app.Decision WITH (UPDLOCK, HOLDLOCK)
        WHERE DecisionId = @EntityId AND ProjectId = @ProjectId AND IsDeleted = 1;
        IF @DisplayName IS NULL
            THROW 50001, N'NOT_FOUND:Deleted decision not found', 1;

        UPDATE app.Decision
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE DecisionId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Decision', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT DecisionId, ProjectId, DecisionNumber, Title, [Status], IsDeleted
                 FROM app.Decision WHERE DecisionId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 5. app.Objective
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Objective'
    BEGIN
        SELECT @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(ObjectiveText, N''), QMeasurable))), 255), N''), N'Objective #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.Objective WITH (UPDLOCK, HOLDLOCK)
        WHERE ObjectiveId = @EntityId AND ProjectId = @ProjectId AND IsDeleted = 1;
        IF @DisplayName IS NULL
            THROW 50001, N'NOT_FOUND:Deleted objective not found', 1;

        UPDATE app.Objective
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE ObjectiveId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Objective', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT ObjectiveId, ProjectId, ObjectiveText, QMeasurable, IsDeleted
                 FROM app.Objective WHERE ObjectiveId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 6. app.AssumptionConstraint
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.AssumptionConstraint'
    BEGIN
        SELECT @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM([Description])), 255), N''), N'Assumption/Constraint #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.AssumptionConstraint WITH (UPDLOCK, HOLDLOCK)
        WHERE AssumptionConstraintId = @EntityId AND ProjectId = @ProjectId AND IsDeleted = 1;
        IF @DisplayName IS NULL
            THROW 50001, N'NOT_FOUND:Deleted assumption/constraint not found', 1;

        UPDATE app.AssumptionConstraint
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE AssumptionConstraintId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.AssumptionConstraint', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT AssumptionConstraintId, ProjectId, [Type], [Description], IsDeleted
                 FROM app.AssumptionConstraint WHERE AssumptionConstraintId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 7. app.Stakeholder (name/email uniqueness)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Stakeholder'
    BEGIN
        DECLARE @StFirst NVARCHAR(255), @StLast NVARCHAR(255), @StEmail NVARCHAR(255), @StDeleted BIT;
        SELECT @StFirst = FirstName, @StLast = LastName, @StEmail = NULLIF(LTRIM(RTRIM(EmailAddress)), N''), @StDeleted = IsDeleted
        FROM app.Stakeholder WITH (UPDLOCK, HOLDLOCK)
        WHERE StakeholderId = @EntityId AND ProjectId = @ProjectId;
        IF @StDeleted IS NULL OR @StDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted stakeholder not found', 1;

        DECLARE @StFull NVARCHAR(255) = LTRIM(RTRIM(CONCAT(@StFirst, N' ', ISNULL(@StLast, N''))));
        IF EXISTS (SELECT 1 FROM app.Stakeholder
                   WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND StakeholderId <> @EntityId
                     AND LTRIM(RTRIM(CONCAT(FirstName, N' ', ISNULL(LastName, N'')))) = @StFull)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active stakeholder already has this name', 1;

            DECLARE @StOrigFirst NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@StFirst, N'')));
            DECLARE @StOrigLast  NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@StLast, N'')));
            DECLARE @StAttempt INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @StSuffix NVARCHAR(24) = CASE WHEN @StAttempt = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@StAttempt AS NVARCHAR(8)) + N')' END;
                IF @StOrigLast <> N''
                BEGIN
                    SET @StFirst = @StOrigFirst;
                    SET @StLast = LEFT(@StOrigLast, 255 - LEN(@StSuffix)) + @StSuffix;
                END
                ELSE
                BEGIN
                    SET @StFirst = LEFT(@StOrigFirst, 255 - LEN(@StSuffix)) + @StSuffix;
                    SET @StLast = @StLast;
                END;
                SET @StFull = LTRIM(RTRIM(CONCAT(@StFirst, N' ', ISNULL(@StLast, N''))));
                IF NOT EXISTS (SELECT 1 FROM app.Stakeholder
                               WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND StakeholderId <> @EntityId
                                 AND LTRIM(RTRIM(CONCAT(FirstName, N' ', ISNULL(LastName, N'')))) = @StFull)
                    BREAK;
                SET @StAttempt = @StAttempt + 1;
            END;
        END;

        IF @StEmail IS NOT NULL AND EXISTS (
               SELECT 1 FROM app.Stakeholder
               WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND StakeholderId <> @EntityId
                 AND EmailAddress IS NOT NULL AND LOWER(LTRIM(RTRIM(EmailAddress))) = LOWER(@StEmail)
           )
            THROW 50005, N'DUPLICATE:An active stakeholder already uses this email address', 1;

        UPDATE app.Stakeholder
        SET FirstName = @StFirst, LastName = @StLast,
            IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE StakeholderId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@StFull, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Stakeholder', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT StakeholderId, ProjectId, FirstName, LastName, EmailAddress, IsDeleted
                 FROM app.Stakeholder WHERE StakeholderId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 8. app.ResponsibilityMatrix (name-unique, max 100; no DeletedAtUtc/DeletedBy cols)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.ResponsibilityMatrix'
    BEGIN
        DECLARE @RmName NVARCHAR(100), @RmDeleted BIT;
        SELECT @RmName = [Name], @RmDeleted = IsDeleted
        FROM app.ResponsibilityMatrix WITH (UPDLOCK, HOLDLOCK)
        WHERE ResponsibilityMatrixId = @EntityId AND ProjectId = @ProjectId;
        IF @RmDeleted IS NULL OR @RmDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted responsibility matrix not found', 1;

        IF EXISTS (SELECT 1 FROM app.ResponsibilityMatrix
                   WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @RmName AND ResponsibilityMatrixId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active matrix already has this name', 1;

            DECLARE @RmOrig NVARCHAR(100) = LTRIM(RTRIM(@RmName));
            DECLARE @RmTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @RmTag NVARCHAR(24) = CASE WHEN @RmTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@RmTry AS NVARCHAR(8)) + N')' END;
                SET @RmName = LEFT(@RmOrig, 100 - LEN(@RmTag)) + @RmTag;
                IF NOT EXISTS (SELECT 1 FROM app.ResponsibilityMatrix WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @RmName AND ResponsibilityMatrixId <> @EntityId)
                    BREAK;
                SET @RmTry = @RmTry + 1;
            END;
        END;

        UPDATE app.ResponsibilityMatrix
        SET [Name] = @RmName, IsDeleted = 0, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE ResponsibilityMatrixId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@RmName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.ResponsibilityMatrix', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT ResponsibilityMatrixId, ProjectId, [Name], FrameworkCode, RowKind, IsDeleted
                 FROM app.ResponsibilityMatrix WHERE ResponsibilityMatrixId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 9. app.Supplier (name-unique, max 255)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Supplier'
    BEGIN
        DECLARE @SupName NVARCHAR(255), @SupDeleted BIT;
        SELECT @SupName = SupplierName, @SupDeleted = IsDeleted
        FROM app.Supplier WITH (UPDLOCK, HOLDLOCK)
        WHERE SupplierId = @EntityId AND ProjectId = @ProjectId;
        IF @SupDeleted IS NULL OR @SupDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted supplier not found', 1;

        IF EXISTS (SELECT 1 FROM app.Supplier
                   WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND SupplierName = @SupName AND SupplierId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active supplier already has this name', 1;

            DECLARE @SupOrig NVARCHAR(255) = LTRIM(RTRIM(@SupName));
            DECLARE @SupTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @SupTag NVARCHAR(24) = CASE WHEN @SupTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@SupTry AS NVARCHAR(8)) + N')' END;
                SET @SupName = LEFT(@SupOrig, 255 - LEN(@SupTag)) + @SupTag;
                IF NOT EXISTS (SELECT 1 FROM app.Supplier WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND SupplierName = @SupName AND SupplierId <> @EntityId)
                    BREAK;
                SET @SupTry = @SupTry + 1;
            END;
        END;

        UPDATE app.Supplier
        SET SupplierName = @SupName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE SupplierId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@SupName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Supplier', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT SupplierId, ProjectId, SupplierName, IsDeleted
                 FROM app.Supplier WHERE SupplierId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 10. app.Keyword (name-unique, max 255)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Keyword'
    BEGIN
        DECLARE @KwName NVARCHAR(255), @KwDeleted BIT;
        SELECT @KwName = [Keyword], @KwDeleted = IsDeleted
        FROM app.Keyword WITH (UPDLOCK, HOLDLOCK)
        WHERE KeywordId = @EntityId AND ProjectId = @ProjectId;
        IF @KwDeleted IS NULL OR @KwDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted keyword not found', 1;

        IF EXISTS (SELECT 1 FROM app.Keyword
                   WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Keyword] = @KwName AND KeywordId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active keyword already has this term', 1;

            DECLARE @KwOrig NVARCHAR(255) = LTRIM(RTRIM(@KwName));
            DECLARE @KwTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @KwTag NVARCHAR(24) = CASE WHEN @KwTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@KwTry AS NVARCHAR(8)) + N')' END;
                SET @KwName = LEFT(@KwOrig, 255 - LEN(@KwTag)) + @KwTag;
                IF NOT EXISTS (SELECT 1 FROM app.Keyword WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Keyword] = @KwName AND KeywordId <> @EntityId)
                    BREAK;
                SET @KwTry = @KwTry + 1;
            END;
        END;

        UPDATE app.Keyword
        SET [Keyword] = @KwName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE KeywordId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@KwName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Keyword', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT KeywordId, ProjectId, [Keyword], [Definition], IsDeleted
                 FROM app.Keyword WHERE KeywordId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 11. app.QuestionAnswer
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.QuestionAnswer'
    BEGIN
        SELECT @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(Question)), 255), N''), N'Q&A #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.QuestionAnswer WITH (UPDLOCK, HOLDLOCK)
        WHERE QuestionAnswerId = @EntityId AND ProjectId = @ProjectId AND IsDeleted = 1;
        IF @DisplayName IS NULL
            THROW 50001, N'NOT_FOUND:Deleted Q&A not found', 1;

        UPDATE app.QuestionAnswer
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE QuestionAnswerId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.QuestionAnswer', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT QuestionAnswerId, ProjectId, Question, IsDeleted
                 FROM app.QuestionAnswer WHERE QuestionAnswerId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 12. app.ParkingLotItem
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.ParkingLotItem'
    BEGIN
        SELECT @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ParkingLotItem)), 255), N''), N'Parking Lot #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.ParkingLotItem WITH (UPDLOCK, HOLDLOCK)
        WHERE ParkingLotItemId = @EntityId AND ProjectId = @ProjectId AND IsDeleted = 1;
        IF @DisplayName IS NULL
            THROW 50001, N'NOT_FOUND:Deleted parking lot item not found', 1;

        UPDATE app.ParkingLotItem
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE ParkingLotItemId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.ParkingLotItem', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT ParkingLotItemId, ProjectId, ParkingLotItem, [Status], IsDeleted
                 FROM app.ParkingLotItem WHERE ParkingLotItemId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 13. app.DailyActivity
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.DailyActivity'
    BEGIN
        SELECT @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(Task, N''), MyActivity))), 255), N''), N'Activity #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.DailyActivity WITH (UPDLOCK, HOLDLOCK)
        WHERE DailyActivityId = @EntityId AND ProjectId = @ProjectId AND IsDeleted = 1;
        IF @DisplayName IS NULL
            THROW 50001, N'NOT_FOUND:Deleted activity not found', 1;

        UPDATE app.DailyActivity
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE DailyActivityId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.DailyActivity', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT DailyActivityId, ProjectId, Task, MyActivity, [Status], IsDeleted
                 FROM app.DailyActivity WHERE DailyActivityId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 14. app.TodoItem
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.TodoItem'
    BEGIN
        DECLARE @TodoCardId INT, @TodoDeleted BIT;
        SELECT @TodoCardId = BoardCardId, @TodoDeleted = IsDeleted,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(TodoItem)), 255), N''), N'To-do #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.TodoItem WITH (UPDLOCK, HOLDLOCK)
        WHERE TodoItemId = @EntityId AND ProjectId = @ProjectId;
        IF @TodoDeleted IS NULL OR @TodoDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted to-do not found', 1;

        IF @TodoCardId IS NOT NULL AND EXISTS (
               SELECT 1 FROM app.TodoItem
               WHERE BoardCardId = @TodoCardId AND IsDeleted = 0 AND TodoItemId <> @EntityId
           )
            THROW 50005, N'DUPLICATE:Another active to-do is already linked to this board card', 1;

        UPDATE app.TodoItem
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE TodoItemId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.TodoItem', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT TodoItemId, ProjectId, TodoItem, [Status], BoardCardId, IsDeleted
                 FROM app.TodoItem WHERE TodoItemId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 15. app.Meeting (+ +/-2s cascade children)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Meeting'
    BEGIN
        DECLARE @MeetDeleted BIT;
        SELECT @MeetDeleted = IsDeleted, @DeletedAtUtc = DeletedAtUtc,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM([Subject])), 255), N''), N'Meeting #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.Meeting WITH (UPDLOCK, HOLDLOCK)
        WHERE MeetingId = @EntityId AND ProjectId = @ProjectId;
        IF @MeetDeleted IS NULL OR @MeetDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted meeting not found', 1;

        UPDATE app.Meeting
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE MeetingId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Meeting', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT MeetingId, ProjectId, [Subject], VisibilityScope, IsDeleted
                 FROM app.Meeting WHERE MeetingId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @RestAg TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.MeetingAgendaItem
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingAgendaItemId, LEFT(LTRIM(RTRIM(inserted.AgendaItem)), 255)
            INTO @RestAg (Id, DisplayName)
            WHERE MeetingId = @EntityId AND IsDeleted = 1
              AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingAgendaItem', CAST(a.Id AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(a.DisplayName, N''), N'Agenda Item #' + CAST(a.Id AS NVARCHAR(16))),
                   (SELECT MeetingAgendaItemId, MeetingId, AgendaItem, IsDeleted
                    FROM app.MeetingAgendaItem WHERE MeetingAgendaItemId = a.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestAg AS a;

            DECLARE @RestDp TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE dp
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingDiscussionPointId, LEFT(LTRIM(RTRIM(inserted.DiscussionPoint)), 255)
            INTO @RestDp (Id, DisplayName)
            FROM app.MeetingDiscussionPoint AS dp
            JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = dp.AgendaItemId AND ag.IsDeleted = 0
            WHERE ag.MeetingId = @EntityId AND dp.IsDeleted = 1
              AND dp.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingDiscussionPoint', CAST(d.Id AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(d.DisplayName, N''), N'Discussion Point #' + CAST(d.Id AS NVARCHAR(16))),
                   (SELECT MeetingDiscussionPointId, AgendaItemId, DiscussionPoint, IsDeleted
                    FROM app.MeetingDiscussionPoint WHERE MeetingDiscussionPointId = d.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestDp AS d;

            DECLARE @RestAct TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE mai
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingActionItemId, LEFT(LTRIM(RTRIM(inserted.[Action])), 255)
            INTO @RestAct (Id, DisplayName)
            FROM app.MeetingActionItem AS mai
            LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
            LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
            LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
            WHERE COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId) = @EntityId
              AND mai.IsDeleted = 1
              AND mai.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND (mai.AgendaItemId IS NULL OR ag.IsDeleted = 0)
              AND (mai.DiscussionPointId IS NULL OR dp.IsDeleted = 0);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingActionItem', CAST(ai.Id AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(ai.DisplayName, N''), N'Action Item #' + CAST(ai.Id AS NVARCHAR(16))),
                   (SELECT MeetingActionItemId, MeetingId, [Action], [Status], IsDeleted
                    FROM app.MeetingActionItem WHERE MeetingActionItemId = ai.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestAct AS ai;

            DECLARE @RestFu TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE fu
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingActionFollowUpId, LEFT(LTRIM(RTRIM(inserted.FollowUp)), 255)
            INTO @RestFu (Id, DisplayName)
            FROM app.MeetingActionFollowUp AS fu
            JOIN app.MeetingActionItem AS mai ON mai.MeetingActionItemId = fu.MeetingActionItemId AND mai.IsDeleted = 0
            WHERE mai.MeetingId = @EntityId AND fu.IsDeleted = 1
              AND fu.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingActionFollowUp', CAST(f.Id AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(f.DisplayName, N''), N'Follow-up #' + CAST(f.Id AS NVARCHAR(16))),
                   (SELECT MeetingActionFollowUpId, MeetingActionItemId, FollowUp, IsDeleted
                    FROM app.MeetingActionFollowUp WHERE MeetingActionFollowUpId = f.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestFu AS f;

            DECLARE @HasChair BIT = CASE WHEN EXISTS (
                SELECT 1 FROM app.MeetingParticipant WHERE MeetingId = @EntityId AND IsDeleted = 0 AND IsChair = 1
            ) THEN 1 ELSE 0 END;
            DECLARE @FirstRestoredChairId INT = CASE WHEN @HasChair = 0 THEN (
                SELECT TOP (1) MeetingParticipantId FROM app.MeetingParticipant
                WHERE MeetingId = @EntityId AND IsDeleted = 1 AND IsChair = 1
                  AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
                ORDER BY MeetingParticipantId
            ) ELSE NULL END;

            DECLARE @RestMp TABLE (Id INT PRIMARY KEY);
            UPDATE mp
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                IsChair = CASE WHEN mp.IsChair = 1 AND mp.MeetingParticipantId = @FirstRestoredChairId THEN 1 ELSE 0 END,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingParticipantId INTO @RestMp (Id)
            FROM app.MeetingParticipant AS mp
            LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = mp.StakeholderId
            WHERE mp.MeetingId = @EntityId AND mp.IsDeleted = 1
              AND mp.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND (mp.StakeholderId IS NULL OR s.IsDeleted = 0)
              AND NOT EXISTS (
                  SELECT 1 FROM app.MeetingParticipant AS liveP
                  WHERE liveP.MeetingId = mp.MeetingId AND liveP.IsDeleted = 0
                    AND ((mp.StakeholderId IS NOT NULL AND liveP.StakeholderId = mp.StakeholderId)
                      OR (mp.GuestName IS NOT NULL AND liveP.GuestName = mp.GuestName))
              );

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingParticipant', CAST(p.Id AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(LEFT(LTRIM(RTRIM(CONCAT(s.FirstName, N' ', ISNULL(s.LastName, N'')))), 255), N''),
                                        NULLIF(LEFT(LTRIM(RTRIM(mp.GuestName)), 255), N'')),
                   (SELECT mp2.MeetingParticipantId, mp2.MeetingId, mp2.StakeholderId, mp2.GuestName, mp2.IsChair, mp2.IsDeleted
                    FROM app.MeetingParticipant AS mp2 WHERE mp2.MeetingParticipantId = p.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestMp AS p
            JOIN app.MeetingParticipant AS mp ON mp.MeetingParticipantId = p.Id
            LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = mp.StakeholderId;

            DECLARE @RestMs TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE ms
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingMinutesSectionId, LEFT(LTRIM(RTRIM(inserted.Title)), 255)
            INTO @RestMs (Id, DisplayName)
            FROM app.MeetingMinutesSection AS ms
            WHERE ms.MeetingId = @EntityId AND ms.IsDeleted = 1
              AND ms.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND (ms.SectionKey IS NULL OR NOT EXISTS (
                  SELECT 1 FROM app.MeetingMinutesSection AS liveMs
                  WHERE liveMs.MeetingId = ms.MeetingId AND liveMs.SectionKey = ms.SectionKey AND liveMs.IsDeleted = 0
              ));

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingMinutesSection', CAST(m.Id AS NVARCHAR(64)),
                   @ProjectId, m.DisplayName,
                   (SELECT ms.MeetingMinutesSectionId, ms.MeetingId, ms.SectionKey, ms.Title, ms.IsDeleted
                    FROM app.MeetingMinutesSection AS ms WHERE ms.MeetingMinutesSectionId = m.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestMs AS m;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 16. app.MeetingAgendaItem (+ +/-2s children)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.MeetingAgendaItem'
    BEGIN
        DECLARE @AgMeetingId INT, @AgMeetingDel BIT, @AgDeleted BIT;
        SELECT @AgMeetingId = m.MeetingId, @AgMeetingDel = m.IsDeleted, @AgDeleted = ag.IsDeleted,
               @DeletedAtUtc = ag.DeletedAtUtc,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ag.AgendaItem)), 255), N''), N'Agenda Item #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.MeetingAgendaItem AS ag WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Meeting AS m ON m.MeetingId = ag.MeetingId
        WHERE ag.MeetingAgendaItemId = @EntityId AND m.ProjectId = @ProjectId;
        IF @AgDeleted IS NULL OR @AgDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted agenda item not found', 1;

        IF @AgMeetingDel = 1
            THROW 50004, N'VALIDATION:Restore parent meeting first before restoring this agenda item', 1;

        UPDATE app.MeetingAgendaItem
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE MeetingAgendaItemId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.MeetingAgendaItem', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT MeetingAgendaItemId, MeetingId, AgendaItem, IsDeleted
                 FROM app.MeetingAgendaItem WHERE MeetingAgendaItemId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @AgDp TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.MeetingDiscussionPoint
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingDiscussionPointId, LEFT(LTRIM(RTRIM(inserted.DiscussionPoint)), 255) INTO @AgDp
            WHERE AgendaItemId = @EntityId AND IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingDiscussionPoint', CAST(d.Id AS NVARCHAR(64)), @ProjectId, d.DisplayName,
                   (SELECT MeetingDiscussionPointId, AgendaItemId, DiscussionPoint, IsDeleted
                    FROM app.MeetingDiscussionPoint WHERE MeetingDiscussionPointId = d.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @AgDp AS d;

            DECLARE @AgAct TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.MeetingActionItem
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingActionItemId, LEFT(LTRIM(RTRIM(inserted.[Action])), 255) INTO @AgAct
            WHERE IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND (AgendaItemId = @EntityId OR DiscussionPointId IN (SELECT Id FROM @AgDp));

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingActionItem', CAST(a.Id AS NVARCHAR(64)), @ProjectId, a.DisplayName,
                   (SELECT MeetingActionItemId, MeetingId, [Action], [Status], IsDeleted
                    FROM app.MeetingActionItem WHERE MeetingActionItemId = a.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @AgAct AS a;

            DECLARE @AgFu TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.MeetingActionFollowUp
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingActionFollowUpId, LEFT(LTRIM(RTRIM(inserted.FollowUp)), 255) INTO @AgFu
            WHERE IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND MeetingActionItemId IN (SELECT Id FROM @AgAct);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingActionFollowUp', CAST(f.Id AS NVARCHAR(64)), @ProjectId, f.DisplayName,
                   (SELECT MeetingActionFollowUpId, MeetingActionItemId, FollowUp, IsDeleted
                    FROM app.MeetingActionFollowUp WHERE MeetingActionFollowUpId = f.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @AgFu AS f;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 17. app.MeetingDiscussionPoint (+ +/-2s children)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.MeetingDiscussionPoint'
    BEGIN
        DECLARE @DpMeetDel BIT, @DpAgDel BIT, @DpDeleted BIT;
        SELECT @DpMeetDel = m.IsDeleted, @DpAgDel = ag.IsDeleted, @DpDeleted = dp.IsDeleted,
               @DeletedAtUtc = dp.DeletedAtUtc,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(dp.DiscussionPoint)), 255), N''), N'Discussion Point #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.MeetingDiscussionPoint AS dp WITH (UPDLOCK, HOLDLOCK)
        JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = dp.AgendaItemId
        JOIN app.Meeting AS m ON m.MeetingId = ag.MeetingId
        WHERE dp.MeetingDiscussionPointId = @EntityId AND m.ProjectId = @ProjectId;
        IF @DpDeleted IS NULL OR @DpDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted discussion point not found', 1;

        IF @DpMeetDel = 1 OR @DpAgDel = 1
            THROW 50004, N'VALIDATION:Restore parent agenda item and meeting first', 1;

        UPDATE app.MeetingDiscussionPoint
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE MeetingDiscussionPointId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.MeetingDiscussionPoint', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT MeetingDiscussionPointId, AgendaItemId, DiscussionPoint, IsDeleted
                 FROM app.MeetingDiscussionPoint WHERE MeetingDiscussionPointId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @DpAct TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.MeetingActionItem
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingActionItemId, LEFT(LTRIM(RTRIM(inserted.[Action])), 255) INTO @DpAct
            WHERE DiscussionPointId = @EntityId AND IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingActionItem', CAST(a.Id AS NVARCHAR(64)), @ProjectId, a.DisplayName,
                   (SELECT MeetingActionItemId, MeetingId, [Action], [Status], IsDeleted
                    FROM app.MeetingActionItem WHERE MeetingActionItemId = a.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @DpAct AS a;

            DECLARE @DpFu TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.MeetingActionFollowUp
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingActionFollowUpId, LEFT(LTRIM(RTRIM(inserted.FollowUp)), 255) INTO @DpFu
            WHERE MeetingActionItemId IN (SELECT Id FROM @DpAct) AND IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingActionFollowUp', CAST(f.Id AS NVARCHAR(64)), @ProjectId, f.DisplayName,
                   (SELECT MeetingActionFollowUpId, MeetingActionItemId, FollowUp, IsDeleted
                    FROM app.MeetingActionFollowUp WHERE MeetingActionFollowUpId = f.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @DpFu AS f;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 18. app.MeetingActionItem (+ +/-2s MeetingActionFollowUp children)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.MeetingActionItem'
    BEGIN
        DECLARE @ActMeetDel BIT, @ActAgDel BIT, @ActDpDel BIT, @ActDeleted BIT;
        SELECT @ActMeetDel = m.IsDeleted,
               @ActAgDel = CASE WHEN mai.AgendaItemId IS NOT NULL AND ag.IsDeleted = 1 THEN 1 ELSE 0 END,
               @ActDpDel = CASE WHEN mai.DiscussionPointId IS NOT NULL AND dp.IsDeleted = 1 THEN 1 ELSE 0 END,
               @ActDeleted = mai.IsDeleted,
               @DeletedAtUtc = mai.DeletedAtUtc,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(mai.[Action])), 255), N''), N'Action Item #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.MeetingActionItem AS mai WITH (UPDLOCK, HOLDLOCK)
        LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
        LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
        LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
        JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId)
        WHERE mai.MeetingActionItemId = @EntityId AND m.ProjectId = @ProjectId;
        IF @ActDeleted IS NULL OR @ActDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted action item not found', 1;

        IF @ActMeetDel = 1 OR @ActAgDel = 1 OR @ActDpDel = 1
            THROW 50004, N'VALIDATION:Restore parent meeting/agenda/discussion point first', 1;

        UPDATE app.MeetingActionItem
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE MeetingActionItemId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.MeetingActionItem', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT MeetingActionItemId, MeetingId, [Action], [Status], IsDeleted
                 FROM app.MeetingActionItem WHERE MeetingActionItemId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @ActFu TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.MeetingActionFollowUp
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.MeetingActionFollowUpId, LEFT(LTRIM(RTRIM(inserted.FollowUp)), 255) INTO @ActFu
            WHERE MeetingActionItemId = @EntityId AND IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.MeetingActionFollowUp', CAST(f.Id AS NVARCHAR(64)), @ProjectId, f.DisplayName,
                   (SELECT MeetingActionFollowUpId, MeetingActionItemId, FollowUp, IsDeleted
                    FROM app.MeetingActionFollowUp WHERE MeetingActionFollowUpId = f.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @ActFu AS f;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 19. app.MeetingActionFollowUp
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.MeetingActionFollowUp'
    BEGIN
        DECLARE @FuMeetDel BIT, @FuActDel BIT, @FuDeleted BIT;
        SELECT @FuMeetDel = m.IsDeleted, @FuActDel = mai.IsDeleted, @FuDeleted = fu.IsDeleted,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(fu.FollowUp)), 255), N''), N'Follow-up #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.MeetingActionFollowUp AS fu WITH (UPDLOCK, HOLDLOCK)
        JOIN app.MeetingActionItem AS mai ON mai.MeetingActionItemId = fu.MeetingActionItemId
        LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
        LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
        LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
        JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId)
        WHERE fu.MeetingActionFollowUpId = @EntityId AND m.ProjectId = @ProjectId;
        IF @FuDeleted IS NULL OR @FuDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted follow-up not found', 1;

        IF @FuMeetDel = 1 OR @FuActDel = 1
            THROW 50004, N'VALIDATION:Restore parent action item and meeting first', 1;

        UPDATE app.MeetingActionFollowUp
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE MeetingActionFollowUpId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.MeetingActionFollowUp', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT MeetingActionFollowUpId, MeetingActionItemId, FollowUp, IsDeleted
                 FROM app.MeetingActionFollowUp WHERE MeetingActionFollowUpId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 20. app.MeetingParticipant (unique Stakeholder/Guest + IsChair trap)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.MeetingParticipant'
    BEGIN
        DECLARE @MpMeetingId INT, @MpStakeholderId INT, @MpGuest NVARCHAR(255), @MpChair BIT,
                @MpMeetDel BIT, @MpStDel BIT, @MpDeleted BIT;
        SELECT @MpMeetingId = mp.MeetingId, @MpStakeholderId = mp.StakeholderId,
               @MpGuest = mp.GuestName, @MpChair = mp.IsChair,
               @MpMeetDel = m.IsDeleted,
               @MpStDel = CASE WHEN mp.StakeholderId IS NOT NULL AND s.IsDeleted = 1 THEN 1 ELSE 0 END,
               @MpDeleted = mp.IsDeleted,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(CONCAT(s.FirstName, N' ', ISNULL(s.LastName, N'')))), 255), N''),
                                       NULLIF(LEFT(LTRIM(RTRIM(mp.GuestName)), 255), N''),
                                       N'Participant #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.MeetingParticipant AS mp WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Meeting AS m ON m.MeetingId = mp.MeetingId
        LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = mp.StakeholderId
        WHERE mp.MeetingParticipantId = @EntityId AND m.ProjectId = @ProjectId;
        IF @MpDeleted IS NULL OR @MpDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted meeting participant not found', 1;

        IF @MpMeetDel = 1 OR @MpStDel = 1
            THROW 50004, N'VALIDATION:Restore parent meeting and stakeholder first', 1;

        IF EXISTS (
            SELECT 1 FROM app.MeetingParticipant
            WHERE MeetingId = @MpMeetingId AND IsDeleted = 0 AND MeetingParticipantId <> @EntityId
              AND ((@MpStakeholderId IS NOT NULL AND StakeholderId = @MpStakeholderId)
                OR (@MpGuest IS NOT NULL AND GuestName = @MpGuest))
        )
            THROW 50005, N'DUPLICATE:This person is already listed on the meeting', 1;

        DECLARE @ClearChair BIT = CASE WHEN @MpChair = 1 AND EXISTS (
            SELECT 1 FROM app.MeetingParticipant
            WHERE MeetingId = @MpMeetingId AND IsDeleted = 0 AND IsChair = 1 AND MeetingParticipantId <> @EntityId
        ) THEN 1 ELSE 0 END;

        UPDATE app.MeetingParticipant
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            IsChair = CASE WHEN @ClearChair = 1 THEN 0 ELSE IsChair END,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE MeetingParticipantId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.MeetingParticipant', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT MeetingParticipantId, MeetingId, StakeholderId, GuestName, IsChair, IsDeleted
                 FROM app.MeetingParticipant WHERE MeetingParticipantId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 21. app.Note (+ +/-2s NoteSection, NoteTab, NotePageComment, Replies)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Note'
    BEGIN
        DECLARE @NoteNbId INT, @NoteDeleted BIT;
        SELECT @NoteNbId = NotebookId, @NoteDeleted = IsDeleted, @DeletedAtUtc = DeletedAtUtc,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(Title)), 255), N''), N'Note #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.Note WITH (UPDLOCK, HOLDLOCK)
        WHERE NoteId = @EntityId AND ProjectId = @ProjectId;
        IF @NoteDeleted IS NULL OR @NoteDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted note not found', 1;

        -- Detach deleted notebook (ungrouped notes remain valid).
        IF @NoteNbId IS NOT NULL AND EXISTS (SELECT 1 FROM app.Notebook WHERE NotebookId = @NoteNbId AND IsDeleted = 1)
            SET @NoteNbId = NULL;

        UPDATE app.Note
        SET NotebookId = @NoteNbId,
            IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE NoteId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Note', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT NoteId, ProjectId, NotebookId, Title, VisibilityScope, IsDeleted
                 FROM app.Note WHERE NoteId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @RestNs TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE ns
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.NoteSectionId, LEFT(LTRIM(RTRIM(inserted.Title)), 255) INTO @RestNs
            FROM app.NoteSection AS ns
            WHERE ns.NoteId = @EntityId AND ns.IsDeleted = 1
              AND ns.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND NOT EXISTS (
                  SELECT 1 FROM app.NoteSection AS liveNs
                  WHERE liveNs.NoteId = @EntityId AND liveNs.Title = ns.Title AND liveNs.IsDeleted = 0
              );

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.NoteSection', CAST(s.Id AS NVARCHAR(64)), @ProjectId, s.DisplayName,
                   (SELECT NoteSectionId, NoteId, Title, IsDeleted
                    FROM app.NoteSection WHERE NoteSectionId = s.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestNs AS s;

            DECLARE @RestNt TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE nt
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.NoteTabId, LEFT(LTRIM(RTRIM(inserted.Title)), 255) INTO @RestNt
            FROM app.NoteTab AS nt
            LEFT JOIN app.NoteSection AS ns ON ns.NoteSectionId = nt.NoteSectionId
            WHERE nt.NoteId = @EntityId AND nt.IsDeleted = 1
              AND nt.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND (nt.NoteSectionId IS NULL OR ns.IsDeleted = 0);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.NoteTab', CAST(t.Id AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(t.DisplayName, N''), N'Page #' + CAST(t.Id AS NVARCHAR(16))),
                   (SELECT NoteTabId, NoteId, NoteSectionId, Title, IsDeleted
                    FROM app.NoteTab WHERE NoteTabId = t.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestNt AS t;

            DECLARE @RestNpc TABLE (Id INT PRIMARY KEY);
            UPDATE npc
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.NotePageCommentId INTO @RestNpc
            FROM app.NotePageComment AS npc
            JOIN app.NoteTab AS nt ON nt.NoteTabId = npc.NoteTabId AND nt.IsDeleted = 0
            WHERE nt.NoteId = @EntityId AND npc.IsDeleted = 1
              AND npc.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            UPDATE npcr
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.NotePageCommentReply AS npcr
            JOIN app.NotePageComment AS npc ON npc.NotePageCommentId = npcr.NotePageCommentId AND npc.IsDeleted = 0
            JOIN app.NoteTab AS nt ON nt.NoteTabId = npc.NoteTabId AND nt.IsDeleted = 0
            WHERE nt.NoteId = @EntityId AND npcr.IsDeleted = 1
              AND npcr.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 22. app.NoteSection (name-unique per NoteId, max 255; + +/-2s NoteTab)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.NoteSection'
    BEGIN
        DECLARE @NsNoteId INT, @NsNoteDel BIT, @NsDeleted BIT, @NsTitle NVARCHAR(255);
        SELECT @NsNoteId = ns.NoteId, @NsNoteDel = n.IsDeleted, @NsDeleted = ns.IsDeleted,
               @NsTitle = ns.Title, @DeletedAtUtc = ns.DeletedAtUtc
        FROM app.NoteSection AS ns WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Note AS n ON n.NoteId = ns.NoteId
        WHERE ns.NoteSectionId = @EntityId AND n.ProjectId = @ProjectId;
        IF @NsDeleted IS NULL OR @NsDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted note section not found', 1;

        IF @NsNoteDel = 1
            THROW 50004, N'VALIDATION:Restore parent note first before restoring this section', 1;

        IF EXISTS (SELECT 1 FROM app.NoteSection WHERE NoteId = @NsNoteId AND IsDeleted = 0 AND Title = @NsTitle AND NoteSectionId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active section in this note already has this title', 1;

            DECLARE @NsOrig NVARCHAR(255) = LTRIM(RTRIM(@NsTitle));
            DECLARE @NsTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @NsTag NVARCHAR(24) = CASE WHEN @NsTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@NsTry AS NVARCHAR(8)) + N')' END;
                SET @NsTitle = LEFT(@NsOrig, 255 - LEN(@NsTag)) + @NsTag;
                IF NOT EXISTS (SELECT 1 FROM app.NoteSection WHERE NoteId = @NsNoteId AND IsDeleted = 0 AND Title = @NsTitle AND NoteSectionId <> @EntityId)
                    BREAK;
                SET @NsTry = @NsTry + 1;
            END;
        END;

        UPDATE app.NoteSection
        SET Title = @NsTitle, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE NoteSectionId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@NsTitle, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.NoteSection', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT NoteSectionId, NoteId, Title, IsDeleted
                 FROM app.NoteSection WHERE NoteSectionId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @NsTabs TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.NoteTab
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.NoteTabId, LEFT(LTRIM(RTRIM(inserted.Title)), 255) INTO @NsTabs
            WHERE NoteSectionId = @EntityId AND IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.NoteTab', CAST(t.Id AS NVARCHAR(64)),
                   @ProjectId, COALESCE(NULLIF(t.DisplayName, N''), N'Page #' + CAST(t.Id AS NVARCHAR(16))),
                   (SELECT NoteTabId, NoteId, NoteSectionId, Title, IsDeleted
                    FROM app.NoteTab WHERE NoteTabId = t.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @NsTabs AS t;
        END;

        -- Pages written since the note's last tab went are in no tab; in a note with tabs such a
        -- page would not be shown, so they join this one (as usp_NoteSection_Create takes them).
        DECLARE @NsLoose TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
        UPDATE app.NoteTab
        SET NoteSectionId = @EntityId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        OUTPUT inserted.NoteTabId, LEFT(LTRIM(RTRIM(inserted.Title)), 255) INTO @NsLoose
        WHERE NoteId = @NsNoteId AND NoteSectionId IS NULL AND IsDeleted = 0;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        SELECT @ActorUserId, N'Move', N'app.NoteTab', CAST(t.Id AS NVARCHAR(64)),
               @ProjectId, COALESCE(NULLIF(t.DisplayName, N''), N'Page #' + CAST(t.Id AS NVARCHAR(16))),
               (SELECT NoteTabId, NoteId, NoteSectionId, SortOrder
                FROM app.NoteTab WHERE NoteTabId = t.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
        FROM @NsLoose AS t;
    END

    -- ---------------------------------------------------------------------
    -- 23. app.NoteTab (+ +/-2s NotePageComment)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.NoteTab'
    BEGIN
        DECLARE @NtNoteDel BIT, @NtSecDel BIT, @NtDeleted BIT;
        SELECT @NtNoteDel = n.IsDeleted,
               @NtSecDel = CASE WHEN nt.NoteSectionId IS NOT NULL AND ns.IsDeleted = 1 THEN 1 ELSE 0 END,
               @NtDeleted = nt.IsDeleted,
               @DeletedAtUtc = nt.DeletedAtUtc,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(nt.Title)), 255), N''), N'Page #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.NoteTab AS nt WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Note AS n ON n.NoteId = nt.NoteId
        LEFT JOIN app.NoteSection AS ns ON ns.NoteSectionId = nt.NoteSectionId
        WHERE nt.NoteTabId = @EntityId AND n.ProjectId = @ProjectId;
        IF @NtDeleted IS NULL OR @NtDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted note page not found', 1;

        IF @NtNoteDel = 1 OR @NtSecDel = 1
            THROW 50004, N'VALIDATION:Restore parent note and section first before restoring this page', 1;

        -- A page deleted before the note had tabs goes in its first tab, or it would not be shown.
        UPDATE nt
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId,
            NoteSectionId = COALESCE(nt.NoteSectionId,
                (SELECT TOP (1) ns.NoteSectionId FROM app.NoteSection AS ns
                 WHERE ns.NoteId = nt.NoteId AND ns.IsDeleted = 0
                 ORDER BY ns.SortOrder, ns.NoteSectionId))
        FROM app.NoteTab AS nt
        WHERE nt.NoteTabId = @EntityId AND nt.IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.NoteTab', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT NoteTabId, NoteId, NoteSectionId, Title, IsDeleted
                 FROM app.NoteTab WHERE NoteTabId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            UPDATE app.NotePageComment
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            WHERE NoteTabId = @EntityId AND IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            UPDATE npcr
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.NotePageCommentReply AS npcr
            JOIN app.NotePageComment AS npc ON npc.NotePageCommentId = npcr.NotePageCommentId AND npc.IsDeleted = 0
            WHERE npc.NoteTabId = @EntityId AND npcr.IsDeleted = 1 AND npcr.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 24. app.Notebook (name-unique per ProjectId, max 255)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Notebook'
    BEGIN
        DECLARE @NbTitle NVARCHAR(255), @NbDeleted BIT;
        SELECT @NbTitle = Title, @NbDeleted = IsDeleted
        FROM app.Notebook WITH (UPDLOCK, HOLDLOCK)
        WHERE NotebookId = @EntityId AND ProjectId = @ProjectId;
        IF @NbDeleted IS NULL OR @NbDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted notebook not found', 1;

        IF EXISTS (SELECT 1 FROM app.Notebook WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND Title = @NbTitle AND NotebookId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active notebook already has this title', 1;

            DECLARE @NbOrig NVARCHAR(255) = LTRIM(RTRIM(@NbTitle));
            DECLARE @NbTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @NbTag NVARCHAR(24) = CASE WHEN @NbTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@NbTry AS NVARCHAR(8)) + N')' END;
                SET @NbTitle = LEFT(@NbOrig, 255 - LEN(@NbTag)) + @NbTag;
                IF NOT EXISTS (SELECT 1 FROM app.Notebook WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND Title = @NbTitle AND NotebookId <> @EntityId)
                    BREAK;
                SET @NbTry = @NbTry + 1;
            END;
        END;

        UPDATE app.Notebook
        SET Title = @NbTitle, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE NotebookId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@NbTitle, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Notebook', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT NotebookId, ProjectId, Title, IsDeleted
                 FROM app.Notebook WHERE NotebookId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 25. app.Board (name-unique, max 200; + +/-2s batch child restore)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Board'
    BEGIN
        DECLARE @BrdName NVARCHAR(200), @BrdDeleted BIT;
        SELECT @BrdName = [Name], @BrdDeleted = IsDeleted, @DeletedAtUtc = DeletedAtUtc
        FROM app.Board WITH (UPDLOCK, HOLDLOCK)
        WHERE BoardId = @EntityId AND ProjectId = @ProjectId;
        IF @BrdDeleted IS NULL OR @BrdDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted board not found', 1;

        IF EXISTS (SELECT 1 FROM app.Board WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @BrdName AND BoardId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active board already has this name', 1;

            DECLARE @BrdOrig NVARCHAR(200) = LTRIM(RTRIM(@BrdName));
            DECLARE @BrdTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @BrdTag NVARCHAR(24) = CASE WHEN @BrdTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@BrdTry AS NVARCHAR(8)) + N')' END;
                SET @BrdName = LEFT(@BrdOrig, 200 - LEN(@BrdTag)) + @BrdTag;
                IF NOT EXISTS (SELECT 1 FROM app.Board WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @BrdName AND BoardId <> @EntityId)
                    BREAK;
                SET @BrdTry = @BrdTry + 1;
            END;
        END;

        UPDATE app.Board
        SET [Name] = @BrdName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE BoardId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@BrdName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Board', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT BoardId, ProjectId, [Name], IsDeleted
                 FROM app.Board WHERE BoardId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @RestCols TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE bc
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.BoardColumnId, LEFT(LTRIM(RTRIM(inserted.[Name])), 255) INTO @RestCols
            FROM app.BoardColumn AS bc
            WHERE bc.BoardId = @EntityId AND bc.IsDeleted = 1 AND bc.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND NOT EXISTS (SELECT 1 FROM app.BoardColumn AS l WHERE l.BoardId = @EntityId AND l.[Name] = bc.[Name] AND l.IsDeleted = 0);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.BoardColumn', CAST(c.Id AS NVARCHAR(64)), @ProjectId, c.DisplayName,
                   (SELECT BoardColumnId, BoardId, [Name], IsDeleted FROM app.BoardColumn WHERE BoardColumnId = c.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestCols AS c;

            DECLARE @RestPhs TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE bp
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.BoardPhaseId, LEFT(LTRIM(RTRIM(inserted.[Name])), 255) INTO @RestPhs
            FROM app.BoardPhase AS bp
            WHERE bp.BoardId = @EntityId AND bp.IsDeleted = 1 AND bp.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND NOT EXISTS (SELECT 1 FROM app.BoardPhase AS l WHERE l.BoardId = @EntityId AND l.[Name] = bp.[Name] AND l.IsDeleted = 0);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.BoardPhase', CAST(p.Id AS NVARCHAR(64)), @ProjectId, p.DisplayName,
                   (SELECT BoardPhaseId, BoardId, [Name], IsDeleted FROM app.BoardPhase WHERE BoardPhaseId = p.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestPhs AS p;

            DECLARE @FirstActiveSp INT = CASE WHEN NOT EXISTS (
                SELECT 1 FROM app.BoardSprint WHERE BoardId = @EntityId AND [State] = 'active' AND IsDeleted = 0
            ) THEN (
                SELECT TOP (1) BoardSprintId FROM app.BoardSprint
                WHERE BoardId = @EntityId AND IsDeleted = 1 AND [State] = 'active'
                  AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
                ORDER BY BoardSprintId
            ) ELSE NULL END;

            DECLARE @RestSps TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE bs
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                [State] = CASE WHEN bs.[State] = 'active' AND bs.BoardSprintId <> ISNULL(@FirstActiveSp, -1) THEN 'planned' ELSE bs.[State] END,
                StartedAtUtc = CASE WHEN bs.[State] = 'active' AND bs.BoardSprintId <> ISNULL(@FirstActiveSp, -1) THEN NULL ELSE bs.StartedAtUtc END,
                CompletedAtUtc = CASE WHEN bs.[State] = 'active' AND bs.BoardSprintId <> ISNULL(@FirstActiveSp, -1) THEN NULL ELSE bs.CompletedAtUtc END,
                BoardPhaseId = CASE WHEN bs.BoardPhaseId IS NOT NULL AND ph.IsDeleted = 1 THEN NULL ELSE bs.BoardPhaseId END,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.BoardSprintId, LEFT(LTRIM(RTRIM(inserted.[Name])), 255) INTO @RestSps
            FROM app.BoardSprint AS bs
            LEFT JOIN app.BoardPhase AS ph ON ph.BoardPhaseId = bs.BoardPhaseId
            WHERE bs.BoardId = @EntityId AND bs.IsDeleted = 1 AND bs.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.BoardSprint', CAST(s.Id AS NVARCHAR(64)), @ProjectId, s.DisplayName,
                   (SELECT BoardSprintId, BoardId, [Name], [State], IsDeleted FROM app.BoardSprint WHERE BoardSprintId = s.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestSps AS s;

            DECLARE @MaxCardSort BIGINT = ISNULL((SELECT MAX(SortKey) FROM app.BoardCard WHERE BoardId = @EntityId AND IsDeleted = 0), 0);
            DECLARE @RestCards TABLE (Id INT PRIMARY KEY);
            ;WITH todo_cards AS (
                SELECT card.BoardCardId,
                       @MaxCardSort + ROW_NUMBER() OVER (ORDER BY card.SortKey, card.BoardCardId) * CAST(1048576 AS BIGINT) AS NewSortKey
                FROM app.BoardCard AS card
                JOIN app.BoardColumn AS col ON col.BoardColumnId = card.BoardColumnId AND col.IsDeleted = 0
                WHERE card.BoardId = @EntityId AND card.IsDeleted = 1 AND card.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
                  AND (card.RequirementId IS NULL OR NOT EXISTS (
                      SELECT 1 FROM app.BoardCard AS l WHERE l.BoardId = @EntityId AND l.RequirementId = card.RequirementId AND l.IsDeleted = 0
                  ))
                  AND (card.KeyDeliverableId IS NULL OR NOT EXISTS (
                      SELECT 1 FROM app.BoardCard AS l WHERE l.BoardId = @EntityId AND l.KeyDeliverableId = card.KeyDeliverableId AND l.IsDeleted = 0
                  ))
            )
            UPDATE c
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                SortKey = tc.NewSortKey,
                BoardSprintId = CASE WHEN c.BoardSprintId IS NOT NULL AND sp.IsDeleted = 1 THEN NULL ELSE c.BoardSprintId END,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.BoardCardId INTO @RestCards
            FROM app.BoardCard AS c
            JOIN todo_cards AS tc ON tc.BoardCardId = c.BoardCardId
            LEFT JOIN app.BoardSprint AS sp ON sp.BoardSprintId = c.BoardSprintId;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.BoardCard', CAST(rc.Id AS NVARCHAR(64)),
                   @ProjectId, LEFT(COALESCE(c.Title, req.Requirement, kd.KeyRequirement), 255),
                   (SELECT c.BoardCardId, c.BoardId, c.BoardColumnId, c.BoardSprintId, c.RequirementId, c.KeyDeliverableId, c.Title, c.SortKey, c.IsDeleted
                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestCards AS rc
            JOIN app.BoardCard AS c ON c.BoardCardId = rc.Id
            LEFT JOIN app.Requirement AS req ON req.RequirementId = c.RequirementId
            LEFT JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = c.KeyDeliverableId;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 26. app.BoardColumn (name-unique per BoardId, max 60)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.BoardColumn'
    BEGIN
        DECLARE @BcBoardId INT, @BcBoardDel BIT, @BcDeleted BIT, @BcName NVARCHAR(60);
        SELECT @BcBoardId = bc.BoardId, @BcBoardDel = b.IsDeleted, @BcDeleted = bc.IsDeleted, @BcName = bc.[Name]
        FROM app.BoardColumn AS bc WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Board AS b ON b.BoardId = bc.BoardId
        WHERE bc.BoardColumnId = @EntityId AND b.ProjectId = @ProjectId;
        IF @BcDeleted IS NULL OR @BcDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted board column not found', 1;

        IF @BcBoardDel = 1
            THROW 50004, N'VALIDATION:Restore parent board first before restoring this column', 1;

        IF EXISTS (SELECT 1 FROM app.BoardColumn WHERE BoardId = @BcBoardId AND IsDeleted = 0 AND [Name] = @BcName AND BoardColumnId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active column on this board already has this name', 1;

            DECLARE @BcOrig NVARCHAR(60) = LTRIM(RTRIM(@BcName));
            DECLARE @BcTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @BcTag NVARCHAR(24) = CASE WHEN @BcTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@BcTry AS NVARCHAR(8)) + N')' END;
                SET @BcName = LEFT(@BcOrig, 60 - LEN(@BcTag)) + @BcTag;
                IF NOT EXISTS (SELECT 1 FROM app.BoardColumn WHERE BoardId = @BcBoardId AND IsDeleted = 0 AND [Name] = @BcName AND BoardColumnId <> @EntityId)
                    BREAK;
                SET @BcTry = @BcTry + 1;
            END;
        END;

        UPDATE app.BoardColumn
        SET [Name] = @BcName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE BoardColumnId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@BcName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.BoardColumn', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT BoardColumnId, BoardId, [Name], Category, IsDeleted
                 FROM app.BoardColumn WHERE BoardColumnId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 27. app.BoardPhase (name-unique per BoardId, max 100)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.BoardPhase'
    BEGIN
        DECLARE @BpBoardId INT, @BpBoardDel BIT, @BpDeleted BIT, @BpName NVARCHAR(100);
        SELECT @BpBoardId = bp.BoardId, @BpBoardDel = b.IsDeleted, @BpDeleted = bp.IsDeleted, @BpName = bp.[Name]
        FROM app.BoardPhase AS bp WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Board AS b ON b.BoardId = bp.BoardId
        WHERE bp.BoardPhaseId = @EntityId AND b.ProjectId = @ProjectId;
        IF @BpDeleted IS NULL OR @BpDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted board phase not found', 1;

        IF @BpBoardDel = 1
            THROW 50004, N'VALIDATION:Restore parent board first before restoring this phase', 1;

        IF EXISTS (SELECT 1 FROM app.BoardPhase WHERE BoardId = @BpBoardId AND IsDeleted = 0 AND [Name] = @BpName AND BoardPhaseId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active phase on this board already has this name', 1;

            DECLARE @BpOrig NVARCHAR(100) = LTRIM(RTRIM(@BpName));
            DECLARE @BpTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @BpTag NVARCHAR(24) = CASE WHEN @BpTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@BpTry AS NVARCHAR(8)) + N')' END;
                SET @BpName = LEFT(@BpOrig, 100 - LEN(@BpTag)) + @BpTag;
                IF NOT EXISTS (SELECT 1 FROM app.BoardPhase WHERE BoardId = @BpBoardId AND IsDeleted = 0 AND [Name] = @BpName AND BoardPhaseId <> @EntityId)
                    BREAK;
                SET @BpTry = @BpTry + 1;
            END;
        END;

        UPDATE app.BoardPhase
        SET [Name] = @BpName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE BoardPhaseId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@BpName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.BoardPhase', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT BoardPhaseId, BoardId, [Name], IsDeleted
                 FROM app.BoardPhase WHERE BoardPhaseId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 28. app.BoardSprint (active sprint downgrade + detach deleted phase)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.BoardSprint'
    BEGIN
        DECLARE @BsBoardId INT, @BsBoardDel BIT, @BsDeleted BIT, @BsState VARCHAR(10), @BsPhaseId INT;
        SELECT @BsBoardId = bs.BoardId, @BsBoardDel = b.IsDeleted, @BsDeleted = bs.IsDeleted,
               @BsState = bs.[State], @BsPhaseId = bs.BoardPhaseId,
               @DisplayName = LEFT(LTRIM(RTRIM(bs.[Name])), 255)
        FROM app.BoardSprint AS bs WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Board AS b ON b.BoardId = bs.BoardId
        WHERE bs.BoardSprintId = @EntityId AND b.ProjectId = @ProjectId;
        IF @BsDeleted IS NULL OR @BsDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted board sprint not found', 1;

        IF @BsBoardDel = 1
            THROW 50004, N'VALIDATION:Restore parent board first before restoring this sprint', 1;

        DECLARE @DowngradeSprint BIT = CASE WHEN @BsState = 'active' AND EXISTS (
            SELECT 1 FROM app.BoardSprint
            WHERE BoardId = @BsBoardId AND [State] = 'active' AND IsDeleted = 0 AND BoardSprintId <> @EntityId
        ) THEN 1 ELSE 0 END;

        IF @BsPhaseId IS NOT NULL AND EXISTS (SELECT 1 FROM app.BoardPhase WHERE BoardPhaseId = @BsPhaseId AND IsDeleted = 1)
            SET @BsPhaseId = NULL;

        UPDATE app.BoardSprint
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            [State] = CASE WHEN @DowngradeSprint = 1 THEN 'planned' ELSE [State] END,
            StartedAtUtc = CASE WHEN @DowngradeSprint = 1 THEN NULL ELSE StartedAtUtc END,
            CompletedAtUtc = CASE WHEN @DowngradeSprint = 1 THEN NULL ELSE CompletedAtUtc END,
            BoardPhaseId = @BsPhaseId,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE BoardSprintId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.BoardSprint', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT BoardSprintId, BoardId, BoardPhaseId, [Name], [State], StartedAtUtc, IsDeleted
                 FROM app.BoardSprint WHERE BoardSprintId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 29. app.BoardCard (SortKey recompute + Req/KD collision + detach sprint)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.BoardCard'
    BEGIN
        DECLARE @CardBoardId INT, @CardSprintId INT, @CardReqId INT, @CardKdId INT,
                @CardBoardDel BIT, @CardColDel BIT, @CardDeleted BIT;
        SELECT @CardBoardId = card.BoardId, @CardSprintId = card.BoardSprintId,
               @CardReqId = card.RequirementId, @CardKdId = card.KeyDeliverableId,
               @CardBoardDel = b.IsDeleted, @CardColDel = col.IsDeleted, @CardDeleted = card.IsDeleted,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(card.Title, req.Requirement, kd.KeyRequirement))), 255), N''),
                                       N'Card #' + CAST(@EntityId AS NVARCHAR(16)))
        FROM app.BoardCard AS card WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Board AS b ON b.BoardId = card.BoardId
        JOIN app.BoardColumn AS col ON col.BoardColumnId = card.BoardColumnId
        LEFT JOIN app.Requirement AS req ON req.RequirementId = card.RequirementId
        LEFT JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = card.KeyDeliverableId
        WHERE card.BoardCardId = @EntityId AND b.ProjectId = @ProjectId;
        IF @CardDeleted IS NULL OR @CardDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted board card not found', 1;

        IF @CardBoardDel = 1 OR @CardColDel = 1
            THROW 50004, N'VALIDATION:Restore parent board and column first before restoring this card', 1;

        IF @CardReqId IS NOT NULL AND EXISTS (
               SELECT 1 FROM app.BoardCard
               WHERE BoardId = @CardBoardId AND RequirementId = @CardReqId AND IsDeleted = 0 AND BoardCardId <> @EntityId
           )
            THROW 50005, N'DUPLICATE:This requirement is already packaged on the board', 1;

        IF @CardKdId IS NOT NULL AND EXISTS (
               SELECT 1 FROM app.BoardCard
               WHERE BoardId = @CardBoardId AND KeyDeliverableId = @CardKdId AND IsDeleted = 0 AND BoardCardId <> @EntityId
           )
            THROW 50005, N'DUPLICATE:This deliverable is already packaged on the board', 1;

        IF @CardSprintId IS NOT NULL AND EXISTS (SELECT 1 FROM app.BoardSprint WHERE BoardSprintId = @CardSprintId AND IsDeleted = 1)
            SET @CardSprintId = NULL;

        DECLARE @NewSortKey BIGINT =
            ISNULL((SELECT MAX(SortKey) FROM app.BoardCard WHERE BoardId = @CardBoardId AND IsDeleted = 0), 0) + 1048576;

        UPDATE app.BoardCard
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            SortKey = @NewSortKey,
            BoardSprintId = @CardSprintId,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE BoardCardId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.BoardCard', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT BoardCardId, BoardId, BoardColumnId, BoardSprintId, RequirementId, KeyDeliverableId, Title, SortKey, IsDeleted
                 FROM app.BoardCard WHERE BoardCardId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 30. app.Checklist (name-unique per ProjectId, max 120; + +/-2s cols/items)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Checklist'
    BEGIN
        DECLARE @ChkName NVARCHAR(120), @ChkDeleted BIT;
        SELECT @ChkName = [Name], @ChkDeleted = IsDeleted, @DeletedAtUtc = DeletedAtUtc
        FROM app.Checklist WITH (UPDLOCK, HOLDLOCK)
        WHERE ChecklistId = @EntityId AND ProjectId = @ProjectId;
        IF @ChkDeleted IS NULL OR @ChkDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted checklist not found', 1;

        IF EXISTS (SELECT 1 FROM app.Checklist WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @ChkName AND ChecklistId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active checklist already has this name', 1;

            DECLARE @ChkOrig NVARCHAR(120) = LTRIM(RTRIM(@ChkName));
            DECLARE @ChkTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @ChkTag NVARCHAR(24) = CASE WHEN @ChkTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@ChkTry AS NVARCHAR(8)) + N')' END;
                SET @ChkName = LEFT(@ChkOrig, 120 - LEN(@ChkTag)) + @ChkTag;
                IF NOT EXISTS (SELECT 1 FROM app.Checklist WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @ChkName AND ChecklistId <> @EntityId)
                    BREAK;
                SET @ChkTry = @ChkTry + 1;
            END;
        END;

        UPDATE app.Checklist
        SET [Name] = @ChkName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE ChecklistId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@ChkName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Checklist', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT ChecklistId, ProjectId, [Name], IsDeleted
                 FROM app.Checklist WHERE ChecklistId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @ChkCols TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE cc
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.ChecklistColumnId, LEFT(LTRIM(RTRIM(inserted.[Name])), 255) INTO @ChkCols
            FROM app.ChecklistColumn AS cc
            WHERE cc.ChecklistId = @EntityId AND cc.IsDeleted = 1 AND cc.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND NOT EXISTS (SELECT 1 FROM app.ChecklistColumn AS l WHERE l.ChecklistId = @EntityId AND l.[Name] = cc.[Name] AND l.IsDeleted = 0);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.ChecklistColumn', CAST(c.Id AS NVARCHAR(64)), @ProjectId, c.DisplayName,
                   (SELECT ChecklistColumnId, ChecklistId, [Name], Kind, IsDeleted FROM app.ChecklistColumn WHERE ChecklistColumnId = c.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @ChkCols AS c;

            DECLARE @ChkItems TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE app.ChecklistItem
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.ChecklistItemId, LEFT(LTRIM(RTRIM(inserted.Title)), 255) INTO @ChkItems
            WHERE ChecklistId = @EntityId AND IsDeleted = 1 AND DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.ChecklistItem', CAST(i.Id AS NVARCHAR(64)), @ProjectId, i.DisplayName,
                   (SELECT ChecklistItemId, ChecklistId, Title, IsDeleted FROM app.ChecklistItem WHERE ChecklistItemId = i.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @ChkItems AS i;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 31. app.ChecklistColumn (name-unique per ChecklistId, max 80)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.ChecklistColumn'
    BEGIN
        DECLARE @CcChkId INT, @CcChkDel BIT, @CcDeleted BIT, @CcName NVARCHAR(80);
        SELECT @CcChkId = cc.ChecklistId, @CcChkDel = c.IsDeleted, @CcDeleted = cc.IsDeleted, @CcName = cc.[Name]
        FROM app.ChecklistColumn AS cc WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Checklist AS c ON c.ChecklistId = cc.ChecklistId
        WHERE cc.ChecklistColumnId = @EntityId AND cc.ProjectId = @ProjectId;
        IF @CcDeleted IS NULL OR @CcDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted checklist column not found', 1;

        IF @CcChkDel = 1
            THROW 50004, N'VALIDATION:Restore parent checklist first before restoring this column', 1;

        IF EXISTS (SELECT 1 FROM app.ChecklistColumn WHERE ChecklistId = @CcChkId AND IsDeleted = 0 AND [Name] = @CcName AND ChecklistColumnId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active column in this checklist already has this name', 1;

            DECLARE @CcOrig NVARCHAR(80) = LTRIM(RTRIM(@CcName));
            DECLARE @CcTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @CcTag NVARCHAR(24) = CASE WHEN @CcTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@CcTry AS NVARCHAR(8)) + N')' END;
                SET @CcName = LEFT(@CcOrig, 80 - LEN(@CcTag)) + @CcTag;
                IF NOT EXISTS (SELECT 1 FROM app.ChecklistColumn WHERE ChecklistId = @CcChkId AND IsDeleted = 0 AND [Name] = @CcName AND ChecklistColumnId <> @EntityId)
                    BREAK;
                SET @CcTry = @CcTry + 1;
            END;
        END;

        UPDATE app.ChecklistColumn
        SET [Name] = @CcName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE ChecklistColumnId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@CcName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.ChecklistColumn', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT ChecklistColumnId, ChecklistId, [Name], Kind, IsDeleted
                 FROM app.ChecklistColumn WHERE ChecklistColumnId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 32. app.ChecklistItem
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.ChecklistItem'
    BEGIN
        DECLARE @CiChkDel BIT, @CiDeleted BIT;
        SELECT @CiChkDel = c.IsDeleted, @CiDeleted = ci.IsDeleted,
               @DisplayName = LEFT(LTRIM(RTRIM(ci.Title)), 255)
        FROM app.ChecklistItem AS ci WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Checklist AS c ON c.ChecklistId = ci.ChecklistId
        WHERE ci.ChecklistItemId = @EntityId AND ci.ProjectId = @ProjectId;
        IF @CiDeleted IS NULL OR @CiDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted checklist item not found', 1;

        IF @CiChkDel = 1
            THROW 50004, N'VALIDATION:Restore parent checklist first before restoring this item', 1;

        UPDATE app.ChecklistItem
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE ChecklistItemId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.ChecklistItem', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT ChecklistItemId, ChecklistId, Title, IsDeleted
                 FROM app.ChecklistItem WHERE ChecklistItemId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 33. app.BpmnDiagram (name-unique, max 120)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.BpmnDiagram'
    BEGIN
        DECLARE @BpmnName NVARCHAR(120), @BpmnDeleted BIT;
        SELECT @BpmnName = [Name], @BpmnDeleted = IsDeleted
        FROM app.BpmnDiagram WITH (UPDLOCK, HOLDLOCK)
        WHERE BpmnDiagramId = @EntityId AND ProjectId = @ProjectId;
        IF @BpmnDeleted IS NULL OR @BpmnDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted BPMN diagram not found', 1;

        IF EXISTS (SELECT 1 FROM app.BpmnDiagram WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @BpmnName AND BpmnDiagramId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active BPMN diagram already has this name', 1;

            DECLARE @BpmnOrig NVARCHAR(120) = LTRIM(RTRIM(@BpmnName));
            DECLARE @BpmnTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @BpmnTag NVARCHAR(24) = CASE WHEN @BpmnTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@BpmnTry AS NVARCHAR(8)) + N')' END;
                SET @BpmnName = LEFT(@BpmnOrig, 120 - LEN(@BpmnTag)) + @BpmnTag;
                IF NOT EXISTS (SELECT 1 FROM app.BpmnDiagram WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @BpmnName AND BpmnDiagramId <> @EntityId)
                    BREAK;
                SET @BpmnTry = @BpmnTry + 1;
            END;
        END;

        UPDATE app.BpmnDiagram
        SET [Name] = @BpmnName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE BpmnDiagramId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@BpmnName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.BpmnDiagram', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT BpmnDiagramId, ProjectId, [Name], IsDeleted
                 FROM app.BpmnDiagram WHERE BpmnDiagramId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 34. app.Whiteboard (name-unique, max 120)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Whiteboard'
    BEGIN
        DECLARE @WbName NVARCHAR(120), @WbDeleted BIT;
        SELECT @WbName = [Name], @WbDeleted = IsDeleted
        FROM app.Whiteboard WITH (UPDLOCK, HOLDLOCK)
        WHERE WhiteboardId = @EntityId AND ProjectId = @ProjectId;
        IF @WbDeleted IS NULL OR @WbDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted whiteboard not found', 1;

        IF EXISTS (SELECT 1 FROM app.Whiteboard WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @WbName AND WhiteboardId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active whiteboard already has this name', 1;

            DECLARE @WbOrig NVARCHAR(120) = LTRIM(RTRIM(@WbName));
            DECLARE @WbTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @WbTag NVARCHAR(24) = CASE WHEN @WbTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@WbTry AS NVARCHAR(8)) + N')' END;
                SET @WbName = LEFT(@WbOrig, 120 - LEN(@WbTag)) + @WbTag;
                IF NOT EXISTS (SELECT 1 FROM app.Whiteboard WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @WbName AND WhiteboardId <> @EntityId)
                    BREAK;
                SET @WbTry = @WbTry + 1;
            END;
        END;

        UPDATE app.Whiteboard
        SET [Name] = @WbName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE WhiteboardId = @EntityId AND IsDeleted = 1;

        EXEC dbo.usp_Whiteboard_SyncFiles
             @WhiteboardId = @EntityId, @QuotaBytes = @QuotaBytes, @ActorUserId = @ActorUserId;

        SET @DisplayName = LEFT(@WbName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Whiteboard', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT WhiteboardId, ProjectId, [Name], IsDeleted
                 FROM app.Whiteboard WHERE WhiteboardId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 35. app.RequirementCanvas (name-unique, max 120)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.RequirementCanvas'
    BEGIN
        DECLARE @RcName NVARCHAR(120), @RcDeleted BIT;
        SELECT @RcName = [Name], @RcDeleted = IsDeleted
        FROM app.RequirementCanvas WITH (UPDLOCK, HOLDLOCK)
        WHERE RequirementCanvasId = @EntityId AND ProjectId = @ProjectId;
        IF @RcDeleted IS NULL OR @RcDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted requirement canvas not found', 1;

        IF EXISTS (SELECT 1 FROM app.RequirementCanvas WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @RcName AND RequirementCanvasId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active requirement canvas already has this name', 1;

            DECLARE @RcOrig NVARCHAR(120) = LTRIM(RTRIM(@RcName));
            DECLARE @RcTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @RcTag NVARCHAR(24) = CASE WHEN @RcTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@RcTry AS NVARCHAR(8)) + N')' END;
                SET @RcName = LEFT(@RcOrig, 120 - LEN(@RcTag)) + @RcTag;
                IF NOT EXISTS (SELECT 1 FROM app.RequirementCanvas WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND [Name] = @RcName AND RequirementCanvasId <> @EntityId)
                    BREAK;
                SET @RcTry = @RcTry + 1;
            END;
        END;

        UPDATE app.RequirementCanvas
        SET [Name] = @RcName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE RequirementCanvasId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@RcName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.RequirementCanvas', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT RequirementCanvasId, ProjectId, [Name], IsDeleted
                 FROM app.RequirementCanvas WHERE RequirementCanvasId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 36. app.Financial (name-unique Title max 150; + +/-2s batch children)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.Financial'
    BEGIN
        DECLARE @FinTitle NVARCHAR(150), @FinEnv NVARCHAR(255), @FinDeleted BIT;
        SELECT @FinTitle = Title, @FinEnv = BudgetEnvelope, @FinDeleted = IsDeleted, @DeletedAtUtc = DeletedAtUtc
        FROM app.Financial WITH (UPDLOCK, HOLDLOCK)
        WHERE FinancialId = @EntityId AND ProjectId = @ProjectId;
        IF @FinDeleted IS NULL OR @FinDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted financial not found', 1;

        IF @FinTitle IS NOT NULL AND LTRIM(RTRIM(@FinTitle)) <> N''
           AND EXISTS (SELECT 1 FROM app.Financial WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND Title = @FinTitle AND FinancialId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active financial already has this title', 1;

            DECLARE @FinOrig NVARCHAR(150) = LTRIM(RTRIM(@FinTitle));
            DECLARE @FinTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @FinTag NVARCHAR(24) = CASE WHEN @FinTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@FinTry AS NVARCHAR(8)) + N')' END;
                SET @FinTitle = LEFT(@FinOrig, 150 - LEN(@FinTag)) + @FinTag;
                IF NOT EXISTS (SELECT 1 FROM app.Financial WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND Title = @FinTitle AND FinancialId <> @EntityId)
                    BREAK;
                SET @FinTry = @FinTry + 1;
            END;
        END;

        UPDATE app.Financial
        SET Title = @FinTitle, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE FinancialId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(@FinTitle, N''), @FinEnv))), 255), N''),
                                    N'Financial #' + CAST(@EntityId AS NVARCHAR(16)));
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.Financial', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT FinancialId, ProjectId, Title, BudgetEnvelope, IsDeleted
                 FROM app.Financial WHERE FinancialId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

        IF @DeletedAtUtc IS NOT NULL
        BEGIN
            SET @FromUtc = DATEADD(SECOND, -2, @DeletedAtUtc);
            SET @ToUtc   = DATEADD(SECOND,  2, @DeletedAtUtc);

            DECLARE @RestFtp TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE ftp
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.FinancialTaxProfileId, LEFT(LTRIM(RTRIM(inserted.[Name])), 255) INTO @RestFtp
            FROM app.FinancialTaxProfile AS ftp
            WHERE ftp.FinancialId = @EntityId AND ftp.IsDeleted = 1 AND ftp.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND NOT EXISTS (SELECT 1 FROM app.FinancialTaxProfile AS l WHERE l.FinancialId = @EntityId AND l.[Name] = ftp.[Name] AND l.IsDeleted = 0);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.FinancialTaxProfile', CAST(t.Id AS NVARCHAR(64)), @ProjectId, t.DisplayName,
                   (SELECT FinancialTaxProfileId, FinancialId, [Name], Rate, IsDeleted FROM app.FinancialTaxProfile WHERE FinancialTaxProfileId = t.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestFtp AS t;

            DECLARE @RestFd TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE fd
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.FinancialDocumentId, LEFT(LTRIM(RTRIM(inserted.[Name])), 255) INTO @RestFd
            FROM app.FinancialDocument AS fd
            WHERE fd.FinancialId = @EntityId AND fd.IsDeleted = 1 AND fd.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND NOT EXISTS (SELECT 1 FROM app.FinancialDocument AS l WHERE l.FinancialId = @EntityId AND l.[Name] = fd.[Name] AND l.IsDeleted = 0);

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.FinancialDocument', CAST(d.Id AS NVARCHAR(64)), @ProjectId, d.DisplayName,
                   (SELECT FinancialDocumentId, FinancialId, [Name], IsDeleted FROM app.FinancialDocument WHERE FinancialDocumentId = d.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestFd AS d;

            DECLARE @RestFl TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE fl
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                FinancialTaxProfileId = CASE WHEN fl.FinancialTaxProfileId IS NOT NULL AND ftp.IsDeleted = 1 THEN NULL ELSE fl.FinancialTaxProfileId END,
                UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.FinancialLineId, LEFT(LTRIM(RTRIM(inserted.[Description])), 255) INTO @RestFl
            FROM app.FinancialLine AS fl
            LEFT JOIN app.FinancialTaxProfile AS ftp ON ftp.FinancialTaxProfileId = fl.FinancialTaxProfileId
            WHERE fl.FinancialId = @EntityId AND fl.IsDeleted = 1 AND fl.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc
              AND (fl.KeyDeliverableId IS NULL OR NOT EXISTS (
                  SELECT 1 FROM app.FinancialLine AS l
                  WHERE l.FinancialId = @EntityId AND l.KeyDeliverableId = fl.KeyDeliverableId AND l.IsDeleted = 0
              ));

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.FinancialLine', CAST(l.Id AS NVARCHAR(64)), @ProjectId, l.DisplayName,
                   (SELECT FinancialLineId, FinancialId, [Section], [Description], IsDeleted FROM app.FinancialLine WHERE FinancialLineId = l.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestFl AS l;

            DECLARE @RestFt TABLE (Id INT PRIMARY KEY, DisplayName NVARCHAR(255) NULL);
            UPDATE ft
            SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            OUTPUT inserted.FinancialTransactionId,
                   COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(inserted.Reference, N''), inserted.[Description]))), 255), N''),
                            CAST(inserted.Amount AS NVARCHAR(32))) INTO @RestFt
            FROM app.FinancialTransaction AS ft
            JOIN app.FinancialLine AS fl ON fl.FinancialLineId = ft.FinancialLineId AND fl.IsDeleted = 0
            WHERE fl.FinancialId = @EntityId AND ft.IsDeleted = 1 AND ft.DeletedAtUtc BETWEEN @FromUtc AND @ToUtc;

            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, N'Restore', N'app.FinancialTransaction', CAST(t.Id AS NVARCHAR(64)), @ProjectId, t.DisplayName,
                   (SELECT FinancialTransactionId, FinancialLineId, Reference, [Description], Amount, IsDeleted FROM app.FinancialTransaction WHERE FinancialTransactionId = t.Id FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @RestFt AS t;
        END;
    END

    -- ---------------------------------------------------------------------
    -- 37. app.FinancialDocument (name-unique per FinancialId, max 200)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.FinancialDocument'
    BEGIN
        DECLARE @FdFinId INT, @FdFinDel BIT, @FdDeleted BIT, @FdName NVARCHAR(200);
        SELECT @FdFinId = fd.FinancialId, @FdFinDel = f.IsDeleted, @FdDeleted = fd.IsDeleted, @FdName = fd.[Name]
        FROM app.FinancialDocument AS fd WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Financial AS f ON f.FinancialId = fd.FinancialId
        WHERE fd.FinancialDocumentId = @EntityId AND f.ProjectId = @ProjectId;
        IF @FdDeleted IS NULL OR @FdDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted financial document not found', 1;

        IF @FdFinDel = 1
            THROW 50004, N'VALIDATION:Restore parent financial first before restoring this document', 1;

        IF EXISTS (SELECT 1 FROM app.FinancialDocument WHERE FinancialId = @FdFinId AND IsDeleted = 0 AND [Name] = @FdName AND FinancialDocumentId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active document on this financial already has this name', 1;

            DECLARE @FdOrig NVARCHAR(200) = LTRIM(RTRIM(@FdName));
            DECLARE @FdTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @FdTag NVARCHAR(24) = CASE WHEN @FdTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@FdTry AS NVARCHAR(8)) + N')' END;
                SET @FdName = LEFT(@FdOrig, 200 - LEN(@FdTag)) + @FdTag;
                IF NOT EXISTS (SELECT 1 FROM app.FinancialDocument WHERE FinancialId = @FdFinId AND IsDeleted = 0 AND [Name] = @FdName AND FinancialDocumentId <> @EntityId)
                    BREAK;
                SET @FdTry = @FdTry + 1;
            END;
        END;

        UPDATE app.FinancialDocument
        SET [Name] = @FdName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE FinancialDocumentId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@FdName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.FinancialDocument', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT FinancialDocumentId, FinancialId, [Name], IsDeleted
                 FROM app.FinancialDocument WHERE FinancialDocumentId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 38. app.FinancialLine (UX_FinancialLine_KeyDeliverable check)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.FinancialLine'
    BEGIN
        DECLARE @FlFinId INT, @FlFinDel BIT, @FlDeleted BIT, @FlKdId INT, @FlTpId INT;
        SELECT @FlFinId = fl.FinancialId, @FlFinDel = f.IsDeleted, @FlDeleted = fl.IsDeleted,
               @FlKdId = fl.KeyDeliverableId, @FlTpId = fl.FinancialTaxProfileId,
               @DisplayName = LEFT(LTRIM(RTRIM(fl.[Description])), 255)
        FROM app.FinancialLine AS fl WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Financial AS f ON f.FinancialId = fl.FinancialId
        WHERE fl.FinancialLineId = @EntityId AND f.ProjectId = @ProjectId;
        IF @FlDeleted IS NULL OR @FlDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted financial line not found', 1;

        IF @FlFinDel = 1
            THROW 50004, N'VALIDATION:Restore parent financial first before restoring this budget line', 1;

        IF @FlKdId IS NOT NULL AND EXISTS (
               SELECT 1 FROM app.FinancialLine
               WHERE FinancialId = @FlFinId AND KeyDeliverableId = @FlKdId AND IsDeleted = 0 AND FinancialLineId <> @EntityId
           )
            THROW 50005, N'DUPLICATE:An active budget line on this financial already links to the same deliverable', 1;

        IF @FlTpId IS NOT NULL AND EXISTS (SELECT 1 FROM app.FinancialTaxProfile WHERE FinancialTaxProfileId = @FlTpId AND IsDeleted = 1)
            SET @FlTpId = NULL;

        UPDATE app.FinancialLine
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            FinancialTaxProfileId = @FlTpId,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE FinancialLineId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.FinancialLine', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT FinancialLineId, FinancialId, [Section], [Description], KeyDeliverableId, IsDeleted
                 FROM app.FinancialLine WHERE FinancialLineId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 39. app.FinancialTransaction
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.FinancialTransaction'
    BEGIN
        DECLARE @FtFinDel BIT, @FtLineDel BIT, @FtDeleted BIT;
        SELECT @FtFinDel = f.IsDeleted, @FtLineDel = fl.IsDeleted, @FtDeleted = ft.IsDeleted,
               @DisplayName = COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(ft.Reference, N''), ft.[Description]))), 255), N''),
                                       CAST(ft.Amount AS NVARCHAR(32)))
        FROM app.FinancialTransaction AS ft WITH (UPDLOCK, HOLDLOCK)
        JOIN app.FinancialLine AS fl ON fl.FinancialLineId = ft.FinancialLineId
        JOIN app.Financial AS f ON f.FinancialId = fl.FinancialId
        WHERE ft.FinancialTransactionId = @EntityId AND f.ProjectId = @ProjectId;
        IF @FtDeleted IS NULL OR @FtDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted financial transaction not found', 1;

        IF @FtFinDel = 1 OR @FtLineDel = 1
            THROW 50004, N'VALIDATION:Restore parent financial and budget line first before restoring this transaction', 1;

        UPDATE app.FinancialTransaction
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE FinancialTransactionId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.FinancialTransaction', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT FinancialTransactionId, FinancialLineId, Reference, [Description], Amount, IsDeleted
                 FROM app.FinancialTransaction WHERE FinancialTransactionId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 40. app.FinancialTaxProfile (name-unique per FinancialId, max 100)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.FinancialTaxProfile'
    BEGIN
        DECLARE @FtpFinId INT, @FtpFinDel BIT, @FtpDeleted BIT, @FtpName NVARCHAR(100);
        SELECT @FtpFinId = ftp.FinancialId, @FtpFinDel = f.IsDeleted, @FtpDeleted = ftp.IsDeleted, @FtpName = ftp.[Name]
        FROM app.FinancialTaxProfile AS ftp WITH (UPDLOCK, HOLDLOCK)
        JOIN app.Financial AS f ON f.FinancialId = ftp.FinancialId
        WHERE ftp.FinancialTaxProfileId = @EntityId AND f.ProjectId = @ProjectId;
        IF @FtpDeleted IS NULL OR @FtpDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted tax profile not found', 1;

        IF @FtpFinDel = 1
            THROW 50004, N'VALIDATION:Restore parent financial first before restoring this tax profile', 1;

        IF EXISTS (SELECT 1 FROM app.FinancialTaxProfile WHERE FinancialId = @FtpFinId AND IsDeleted = 0 AND [Name] = @FtpName AND FinancialTaxProfileId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active tax profile on this financial already has this name', 1;

            DECLARE @FtpOrig NVARCHAR(100) = LTRIM(RTRIM(@FtpName));
            DECLARE @FtpTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @FtpTag NVARCHAR(24) = CASE WHEN @FtpTry = 1 THEN N' (Restored)' ELSE N' (Restored ' + CAST(@FtpTry AS NVARCHAR(8)) + N')' END;
                SET @FtpName = LEFT(@FtpOrig, 100 - LEN(@FtpTag)) + @FtpTag;
                IF NOT EXISTS (SELECT 1 FROM app.FinancialTaxProfile WHERE FinancialId = @FtpFinId AND IsDeleted = 0 AND [Name] = @FtpName AND FinancialTaxProfileId <> @EntityId)
                    BREAK;
                SET @FtpTry = @FtpTry + 1;
            END;
        END;

        UPDATE app.FinancialTaxProfile
        SET [Name] = @FtpName, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE FinancialTaxProfileId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@FtpName, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.FinancialTaxProfile', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT FinancialTaxProfileId, FinancialId, [Name], Rate, IsDeleted
                 FROM app.FinancialTaxProfile WHERE FinancialTaxProfileId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 41. app.FileAttachment (live parent link + sp_getapplock + @QuotaBytes)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.FileAttachment'
    BEGIN
        DECLARE @FaDeleted BIT, @FaSize BIGINT, @FaHasOwner BIT, @FaOwnerLive BIT;
        SELECT @FaDeleted = fa.IsDeleted,
               @FaSize = fa.SizeBytes,
               @DisplayName = LEFT(LTRIM(RTRIM(fa.FileName)), 255),
               @FaHasOwner = CASE WHEN daf.FileAttachmentId IS NOT NULL
                                    OR nf.FileAttachmentId IS NOT NULL
                                    OR fdf.FileAttachmentId IS NOT NULL
                                    OR pf.FileAttachmentId IS NOT NULL
                                    OR kdf.FileAttachmentId IS NOT NULL
                                    OR rqf.FileAttachmentId IS NOT NULL
                                    OR spf.FileAttachmentId IS NOT NULL
                                    OR mtf.FileAttachmentId IS NOT NULL
                                    OR dcf.FileAttachmentId IS NOT NULL
                                    OR rif.FileAttachmentId IS NOT NULL
                                    OR bcf.FileAttachmentId IS NOT NULL
                                    OR wbf.FileAttachmentId IS NOT NULL THEN 1 ELSE 0 END,
               @FaOwnerLive = CASE WHEN daf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN da.DailyActivityId IS NOT NULL AND da.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN nf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN n.NoteId IS NOT NULL AND n.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN fdf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN fd.FinancialDocumentId IS NOT NULL AND fd.IsDeleted = 0
                                               AND fn.FinancialId IS NOT NULL AND fn.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN pf.FileAttachmentId IS NOT NULL THEN 1
                                   WHEN kdf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN kdo.KeyDeliverableId IS NOT NULL AND kdo.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN rqf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN rqo.RequirementId IS NOT NULL AND rqo.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN spf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN spo.SupplierId IS NOT NULL AND spo.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN mtf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN mto.MeetingId IS NOT NULL AND mto.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN dcf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN dco.DecisionId IS NOT NULL AND dco.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN rif.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN rio.RiskIssueId IS NOT NULL AND rio.IsDeleted = 0 THEN 1 ELSE 0 END
                                   WHEN bcf.FileAttachmentId IS NOT NULL
                                   THEN CASE WHEN bco.BoardCardId IS NOT NULL AND bco.IsDeleted = 0
                                               AND bco_b.BoardId IS NOT NULL AND bco_b.IsDeleted = 0 THEN 1 ELSE 0 END
                                   -- A whiteboard's picture comes back with its whiteboard, never alone.
                                   WHEN wbf.FileAttachmentId IS NOT NULL THEN 0
                                   ELSE 0 END
        FROM app.FileAttachment AS fa WITH (UPDLOCK, HOLDLOCK)
        LEFT JOIN app.DailyActivityFile AS daf ON daf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.DailyActivity AS da ON da.DailyActivityId = daf.DailyActivityId
        LEFT JOIN app.NoteFile AS nf ON nf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Note AS n ON n.NoteId = nf.NoteId
        LEFT JOIN app.FinancialDocumentFile AS fdf ON fdf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.FinancialDocument AS fd ON fd.FinancialDocumentId = fdf.FinancialDocumentId
        LEFT JOIN app.Financial AS fn ON fn.FinancialId = fd.FinancialId
        LEFT JOIN app.ProjectFile AS pf ON pf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.KeyDeliverableFile AS kdf ON kdf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.KeyDeliverable AS kdo ON kdo.KeyDeliverableId = kdf.KeyDeliverableId
        LEFT JOIN app.RequirementFile AS rqf ON rqf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Requirement AS rqo ON rqo.RequirementId = rqf.RequirementId
        LEFT JOIN app.SupplierFile AS spf ON spf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Supplier AS spo ON spo.SupplierId = spf.SupplierId
        LEFT JOIN app.MeetingFile AS mtf ON mtf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Meeting AS mto ON mto.MeetingId = mtf.MeetingId
        LEFT JOIN app.DecisionFile AS dcf ON dcf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Decision AS dco ON dco.DecisionId = dcf.DecisionId
        LEFT JOIN app.RiskIssueFile AS rif ON rif.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.RiskIssue AS rio ON rio.RiskIssueId = rif.RiskIssueId
        LEFT JOIN app.BoardCardFile AS bcf ON bcf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.BoardCard AS bco ON bco.BoardCardId = bcf.BoardCardId
        LEFT JOIN app.Board AS bco_b ON bco_b.BoardId = bco.BoardId
        LEFT JOIN app.WhiteboardFile AS wbf ON wbf.FileAttachmentId = fa.FileAttachmentId
        WHERE fa.FileAttachmentId = @EntityId AND fa.ProjectId = @ProjectId;
        IF @FaDeleted IS NULL OR @FaDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted attachment not found', 1;

        IF @FaHasOwner = 0 OR @FaOwnerLive = 0
            THROW 50004, N'VALIDATION:Restore parent record first before restoring this attachment', 1;

        IF @FaSize IS NOT NULL
        BEGIN
            IF @QuotaBytes IS NULL OR @QuotaBytes <= 0
                THROW 50004, N'VALIDATION:A positive attachment quota is required', 1;

            DECLARE @Bucket NVARCHAR(64) =
                CASE WHEN @ProjectId IS NOT NULL
                     THEN N'file-quota:' + CAST(@ProjectId AS NVARCHAR(12))
                     ELSE N'file-quota:user:' + CAST(@ActorUserId AS NVARCHAR(12))
                END;
            DECLARE @Lock INT;
            EXEC @Lock = sp_getapplock @Resource = @Bucket, @LockMode = 'Exclusive',
                                       @LockOwner = 'Transaction', @LockTimeout = 15000;
            IF @Lock < 0
                THROW 50999, N'INTERNAL:The attachment quota is busy', 1;

            DECLARE @Used BIGINT =
                ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                        WHERE IsDeleted = 0 AND ProjectId = @ProjectId), 0);
            IF @Used + @FaSize > @QuotaBytes
                THROW 50006, N'QUOTA_EXCEEDED:The project has no room for this file', 1;
        END;

        UPDATE app.FileAttachment
        SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE FileAttachmentId = @EntityId AND IsDeleted = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.FileAttachment', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT FileAttachmentId, ProjectId, FileName, ContentType, SizeBytes, Sha256, StorageLocation, IsDeleted
                 FROM app.FileAttachment WHERE FileAttachmentId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    -- ---------------------------------------------------------------------
    -- 42. app.GovernanceReport (document number unique per live project report)
    -- ---------------------------------------------------------------------
    ELSE IF @EntityName = N'app.GovernanceReport'
    BEGIN
        DECLARE @GrDeleted BIT, @GrNumber NVARCHAR(120), @GrTitle NVARCHAR(255);
        SELECT @GrDeleted = IsDeleted, @GrNumber = DocumentNumber, @GrTitle = Title
        FROM app.GovernanceReport WITH (UPDLOCK, HOLDLOCK)
        WHERE ReportId = @EntityId AND ProjectId = @ProjectId;
        IF @GrDeleted IS NULL OR @GrDeleted = 0
            THROW 50001, N'NOT_FOUND:Deleted report not found', 1;

        IF EXISTS (SELECT 1 FROM app.GovernanceReport WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND DocumentNumber = @GrNumber AND ReportId <> @EntityId)
        BEGIN
            IF @CollisionPolicy = 'refuse'
                THROW 50005, N'DUPLICATE:An active report in this project already has this document number', 1;

            DECLARE @GrOrig NVARCHAR(120) = LTRIM(RTRIM(@GrNumber));
            DECLARE @GrTry INT = 1;
            WHILE 1 = 1
            BEGIN
                DECLARE @GrTag NVARCHAR(16) = N'-R' + CAST(@GrTry AS NVARCHAR(8));
                SET @GrNumber = LEFT(@GrOrig, 120 - LEN(@GrTag)) + @GrTag;
                IF NOT EXISTS (SELECT 1 FROM app.GovernanceReport WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND DocumentNumber = @GrNumber AND ReportId <> @EntityId)
                    BREAK;
                SET @GrTry = @GrTry + 1;
            END;
        END;

        UPDATE app.GovernanceReport
        SET DocumentNumber = @GrNumber, IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
            UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
        WHERE ReportId = @EntityId AND IsDeleted = 1;

        SET @DisplayName = LEFT(@GrNumber + N' ' + @GrTitle, 255);
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Restore', N'app.GovernanceReport', CAST(@EntityId AS NVARCHAR(64)), @ProjectId, @DisplayName,
                (SELECT ReportId, ProjectId, ReportType, Title, DocumentNumber, VersionLabel, ReleaseState, IsDeleted
                 FROM app.GovernanceReport WHERE ReportId = @EntityId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    ELSE
        THROW 50004, N'VALIDATION:Unsupported entity type for restore', 1;

    IF @EntityName = N'app.KeyDeliverable'
        EXEC internal.usp_KeyDeliverable_RollUp
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @FromKeyDeliverableId = @EntityId;

    EXEC internal.usp_Person_LinkNames @ActorUserId = @ActorUserId, @ProjectId = @ProjectId;
    EXEC internal.usp_Assignment_SyncProject @ActorUserId = @ActorUserId, @ProjectId = @ProjectId;

    EXEC internal.usp_SearchDocument_SyncProject @ProjectId = @ProjectId;

    COMMIT;

    SELECT @EntityName AS EntityName,
           @EntityId   AS EntityId,
           @DisplayName AS DisplayName;
END;
GO
