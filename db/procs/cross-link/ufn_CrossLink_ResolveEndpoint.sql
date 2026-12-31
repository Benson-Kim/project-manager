-- ufn_CrossLink_ResolveEndpoint — resolves a cross-link or page-note endpoint against its live
-- entity table and live app.Project (IsDeleted = 0), returning 0 rows when the target is absent,
-- deleted, or structurally invalid for its module.
-- Never trusts stored ProjectId on entities that can move between projects or standalone
-- (app.Board, app.TodoItem, app.DailyActivity, app.Note), and delegates Todo/Board access to
-- ufn_TodoItem_AccessLevel and ufn_Board_AccessLevel (ADR-0074).
-- Multi-statement on purpose: an inline version copies every module's branch, each with its access
-- checks, into each caller's plan. The link list took over 20 s and 700 MB to compile that way.
-- @ActorRole must come from dbo.usp_User_GetActorRole. Procs only; app never calls it.
USE ProjectManager;
GO
-- CREATE OR ALTER cannot turn the inline function of an earlier version into this one.
IF OBJECT_ID(N'dbo.ufn_CrossLink_ResolveEndpoint', N'IF') IS NOT NULL
    DROP FUNCTION dbo.ufn_CrossLink_ResolveEndpoint;
GO
CREATE OR ALTER FUNCTION dbo.ufn_CrossLink_ResolveEndpoint
(
    @ModuleKey       NVARCHAR(40),
    @StoredProjectId INT,
    @EntityId        INT,
    @SubEntityId     INT,
    @AnchorKey       NVARCHAR(80),
    @ActorRole       NVARCHAR(50),
    @ActorUserId     INT
)
RETURNS @Place TABLE (
    LiveProjectId    INT          NULL,
    AccessLevel      NVARCHAR(20) NULL,
    IsGlobalPersonal BIT          NOT NULL
)
AS
BEGIN
    -- 1-2. Global personal spaces: dashboard & reports
    IF @ModuleKey IN (N'dashboard', N'reports')
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT CAST(NULL AS INT) AS LiveProjectId, acc.AccessLevel, CAST(1 AS BIT) AS IsGlobalPersonal
        FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, NULL, 1) acc
        WHERE @StoredProjectId IS NULL AND @EntityId IS NULL AND @SubEntityId IS NULL;

    -- 3a. Project overview (project page only, no entity)
    IF @ModuleKey = N'project-overview'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        WHERE @StoredProjectId IS NOT NULL AND @EntityId IS NULL AND @SubEntityId IS NULL
          AND p.ProjectId = @StoredProjectId AND p.IsDeleted = 0;

    -- 3b. Financials project-math (project page only, no entity)
    IF @ModuleKey = N'financials-project-math'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'financials') cr
        WHERE @StoredProjectId IS NOT NULL AND @EntityId IS NULL AND @SubEntityId IS NULL
          AND p.ProjectId = @StoredProjectId AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 4. objectives
    IF @ModuleKey = N'objectives'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Objective e ON e.ObjectiveId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'objectives') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.ObjectiveId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 5. requirements
    IF @ModuleKey = N'requirements'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Requirement e ON e.RequirementId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'requirements') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.RequirementId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 6. deliverables & 8. deliverables-gantt
    IF @ModuleKey IN (N'deliverables', N'deliverables-gantt')
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.KeyDeliverable e ON e.KeyDeliverableId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'key-deliverables') cr
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, p.ProjectId, e.VisibilityScope) vis
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.KeyDeliverableId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1
          AND vis.CanSee = 1;

    -- 7. deliverables-canvas (optional RequirementCanvas + optional Requirement inspector subentity)
    IF @ModuleKey = N'deliverables-canvas'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.RequirementCanvas c ON c.RequirementCanvasId = @EntityId AND c.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'requirements') cr
        WHERE @StoredProjectId IS NOT NULL
          AND (@EntityId IS NOT NULL OR @SubEntityId IS NULL)
          AND (@EntityId IS NULL OR c.RequirementCanvasId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE c.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1
          AND (@SubEntityId IS NULL OR @AnchorKey = CONCAT(N'requirement:', @SubEntityId))
          AND (@SubEntityId IS NULL OR EXISTS (
              SELECT 1 FROM app.Requirement r
              WHERE r.RequirementId = @SubEntityId AND r.ProjectId = p.ProjectId AND r.IsDeleted = 0
          ));

    -- 9. stakeholders & 10. stakeholders-matrix
    IF @ModuleKey IN (N'stakeholders', N'stakeholders-matrix')
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Stakeholder e ON e.StakeholderId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'stakeholders') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.StakeholderId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 11. responsibility
    IF @ModuleKey = N'responsibility'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.ResponsibilityMatrix e ON e.ResponsibilityMatrixId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'stakeholders') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.ResponsibilityMatrixId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 12. suppliers
    IF @ModuleKey = N'suppliers'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Supplier e ON e.SupplierId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'suppliers') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.SupplierId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 13. keywords (project-scoped page; entity must match @StoredProjectId)
    IF @ModuleKey = N'keywords'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Keyword e ON e.KeywordId = @EntityId AND e.IsDeleted = 0 AND e.ProjectId = @StoredProjectId
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'keywords') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.KeywordId IS NOT NULL)
          AND p.ProjectId = @StoredProjectId
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 14a. daily-activity (page-level)
    IF @ModuleKey = N'daily-activity'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CASE WHEN @StoredProjectId IS NULL THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END
        FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, @StoredProjectId, 1) acc
        LEFT JOIN app.Project p ON p.ProjectId = @StoredProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @StoredProjectId, N'daily-activities') cr
        WHERE @EntityId IS NULL AND @SubEntityId IS NULL
          AND (@StoredProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    -- 14b. daily-activity (entity-level, live ProjectId)
    IF @ModuleKey = N'daily-activity'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT d.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.DailyActivity d
        LEFT JOIN app.Project p ON p.ProjectId = d.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, d.ProjectId, 1) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, d.ProjectId, N'daily-activities') cr
        WHERE @EntityId IS NOT NULL AND @SubEntityId IS NULL
          AND d.DailyActivityId = @EntityId AND d.IsDeleted = 0
          AND (d.ProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    -- 15a. todo (page-level)
    IF @ModuleKey = N'todo'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CASE WHEN @StoredProjectId IS NULL THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END
        FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, @StoredProjectId, 1) acc
        LEFT JOIN app.Project p ON p.ProjectId = @StoredProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @StoredProjectId, N'todo-items') cr
        WHERE @EntityId IS NULL AND @SubEntityId IS NULL
          AND (@StoredProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    -- 15b. todo (entity-level, delegates to ufn_TodoItem_AccessLevel with live ProjectId)
    IF @ModuleKey = N'todo'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT t.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.TodoItem t
        LEFT JOIN app.Project p ON p.ProjectId = t.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'todo-items') cr
        WHERE @EntityId IS NOT NULL AND @SubEntityId IS NULL
          AND t.TodoItemId = @EntityId AND t.IsDeleted = 0
          AND (t.ProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    -- 16a. calendar (project page-level)
    IF @ModuleKey = N'calendar'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'todo-items') cr
        WHERE @StoredProjectId IS NOT NULL AND @EntityId IS NULL AND @SubEntityId IS NULL
          AND p.ProjectId = @StoredProjectId AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 16b. calendar (optional TodoItem entity, project-bound)
    IF @ModuleKey = N'calendar'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT t.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.TodoItem t
        JOIN app.Project p ON p.ProjectId = t.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'todo-items') cr
        WHERE @StoredProjectId IS NOT NULL AND @EntityId IS NOT NULL AND @SubEntityId IS NULL
          AND t.TodoItemId = @EntityId AND t.IsDeleted = 0 AND t.ProjectId IS NOT NULL
          AND cr.CanRead = 1;

    -- 17. questions-answers
    IF @ModuleKey = N'questions-answers'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.QuestionAnswer e ON e.QuestionAnswerId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'questions-answers') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.QuestionAnswerId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 18. parking-lot
    IF @ModuleKey = N'parking-lot'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.ParkingLotItem e ON e.ParkingLotItemId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'parking-lot') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.ParkingLotItemId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 19. assumptions-constraints
    IF @ModuleKey = N'assumptions-constraints'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.AssumptionConstraint e ON e.AssumptionConstraintId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'assumptions-constraints') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.AssumptionConstraintId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 20. risks-issues
    IF @ModuleKey = N'risks-issues'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.RiskIssue e ON e.RiskIssueId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'risks-issues') cr
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, p.ProjectId, e.VisibilityScope) vis
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.RiskIssueId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1
          AND vis.CanSee = 1;

    -- 21. decisions
    IF @ModuleKey = N'decisions'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Decision e ON e.DecisionId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'decisions') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.DecisionId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 22. whiteboard (the page, then one board; in a project or shared without one)
    IF @ModuleKey = N'whiteboard'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, @StoredProjectId, 1) acc
        LEFT JOIN app.Project p ON p.ProjectId = @StoredProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @StoredProjectId, N'whiteboard') cr
        WHERE @EntityId IS NULL AND @SubEntityId IS NULL
          AND (@StoredProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    IF @ModuleKey = N'whiteboard'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT e.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Whiteboard e
        LEFT JOIN app.Project p ON p.ProjectId = e.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, e.ProjectId, 1) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, e.ProjectId, N'whiteboard') cr
        WHERE @EntityId IS NOT NULL AND @SubEntityId IS NULL
          AND e.WhiteboardId = @EntityId AND e.IsDeleted = 0
          AND (e.ProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    -- 23. bpmn
    IF @ModuleKey = N'bpmn'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.BpmnDiagram e ON e.BpmnDiagramId = @EntityId AND e.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'bpmn') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR e.BpmnDiagramId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE e.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    -- 24. meetings (optional Meeting + optional MeetingMinutesSection / MeetingActionItem subentity)
    IF @ModuleKey = N'meetings'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Meeting m ON m.MeetingId = @EntityId AND m.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'meetings') cr
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, p.ProjectId, m.VisibilityScope) vis
        WHERE @StoredProjectId IS NOT NULL
          AND (@EntityId IS NOT NULL OR @SubEntityId IS NULL)
          AND (@EntityId IS NULL OR m.MeetingId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE m.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1
          AND vis.CanSee = 1
          AND (
              @SubEntityId IS NULL
              OR (ISNULL(@AnchorKey, N'') LIKE N'action%' AND EXISTS (
                  SELECT 1 FROM app.MeetingActionItem mai
                  WHERE mai.MeetingActionItemId = @SubEntityId AND mai.MeetingId = m.MeetingId AND mai.IsDeleted = 0
              ))
              OR (ISNULL(@AnchorKey, N'') NOT LIKE N'action%' AND EXISTS (
                  SELECT 1 FROM app.MeetingMinutesSection mms
                  WHERE mms.MeetingMinutesSectionId = @SubEntityId AND mms.MeetingId = m.MeetingId AND mms.IsDeleted = 0
              ))
          );

    -- 25a. board (page-level)
    IF @ModuleKey = N'board'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, @StoredProjectId, 1) acc
        LEFT JOIN app.Project p ON p.ProjectId = @StoredProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @StoredProjectId, N'boards') cr
        WHERE @EntityId IS NULL AND @SubEntityId IS NULL
          AND (@StoredProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    -- 25b. board (entity-level, delegates to ufn_Board_AccessLevel with live ProjectId + optional BoardCard)
    IF @ModuleKey = N'board'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT b.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Board b
        LEFT JOIN app.Project p ON p.ProjectId = b.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_Board_AccessLevel(@ActorRole, @ActorUserId, b.ProjectId, b.CreatedBy) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, b.ProjectId, N'boards') cr
        WHERE @EntityId IS NOT NULL
          AND b.BoardId = @EntityId AND b.IsDeleted = 0
          AND (b.ProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1
          AND (@SubEntityId IS NULL OR EXISTS (
              SELECT 1 FROM app.BoardCard bc
              WHERE bc.BoardCardId = @SubEntityId AND bc.BoardId = b.BoardId AND bc.IsDeleted = 0
          ));

    -- 26. checklists (optional Checklist + optional ChecklistItem subentity)
    IF @ModuleKey = N'checklists'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Checklist c ON c.ChecklistId = @EntityId AND c.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'checklists') cr
        WHERE @StoredProjectId IS NOT NULL
          AND (@EntityId IS NOT NULL OR @SubEntityId IS NULL)
          AND (@EntityId IS NULL OR c.ChecklistId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE c.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1
          AND (@SubEntityId IS NULL OR EXISTS (
              SELECT 1 FROM app.ChecklistItem ci
              WHERE ci.ChecklistItemId = @SubEntityId AND ci.ChecklistId = c.ChecklistId AND ci.IsDeleted = 0
          ));

    -- 27a. note (page-level)
    IF @ModuleKey = N'note'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, @StoredProjectId, 1) acc
        LEFT JOIN app.Project p ON p.ProjectId = @StoredProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @StoredProjectId, N'notes') cr
        WHERE @EntityId IS NULL AND @SubEntityId IS NULL
          AND (@StoredProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1;

    -- 27b. note (entity-level, live ProjectId + optional NoteTab subentity)
    IF @ModuleKey = N'note'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT n.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Note n
        LEFT JOIN app.Project p ON p.ProjectId = n.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, n.ProjectId, 1) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, n.ProjectId, N'notes') cr
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, n.ProjectId, n.VisibilityScope) vis
        WHERE @EntityId IS NOT NULL
          AND n.NoteId = @EntityId AND n.IsDeleted = 0
          AND (n.ProjectId IS NULL OR p.ProjectId IS NOT NULL)
          AND cr.CanRead = 1
          AND vis.CanSee = 1
          AND (@SubEntityId IS NULL OR EXISTS (
              SELECT 1 FROM app.NoteTab nt
              WHERE nt.NoteTabId = @SubEntityId AND nt.NoteId = n.NoteId AND nt.IsDeleted = 0
          ));

    -- 28. financials-budget (optional Financial + optional FinancialLine subentity)
    IF @ModuleKey = N'financials-budget'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Financial f ON f.FinancialId = @EntityId AND f.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'financials') cr
        WHERE @StoredProjectId IS NOT NULL
          AND (@EntityId IS NOT NULL OR @SubEntityId IS NULL)
          AND (@EntityId IS NULL OR f.FinancialId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE f.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1
          AND (@SubEntityId IS NULL OR EXISTS (
              SELECT 1 FROM app.FinancialLine fl
              WHERE fl.FinancialLineId = @SubEntityId AND fl.FinancialId = f.FinancialId AND fl.IsDeleted = 0
          ));

    -- 29. financials-monitoring
    IF @ModuleKey = N'financials-monitoring'
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Financial f ON f.FinancialId = @EntityId AND f.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'financials') crFin
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'financial-tax-invoices') crTax
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@EntityId IS NULL OR f.FinancialId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE f.ProjectId END
          AND p.IsDeleted = 0
          AND crFin.CanRead = 1
          AND crTax.CanRead = 1;

    -- 30-31 & 33. financials-documents, financials-settings, financials-sheet
    IF @ModuleKey IN (N'financials-documents', N'financials-settings', N'financials-sheet')
        INSERT INTO @Place (LiveProjectId, AccessLevel, IsGlobalPersonal)
        SELECT p.ProjectId, acc.AccessLevel, CAST(0 AS BIT)
        FROM app.Project p
        LEFT JOIN app.Financial f ON f.FinancialId = @EntityId AND f.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'financials') cr
        WHERE @StoredProjectId IS NOT NULL AND @SubEntityId IS NULL
          AND (@ModuleKey <> N'financials-sheet' OR @EntityId IS NOT NULL)
          AND (@EntityId IS NULL OR f.FinancialId IS NOT NULL)
          AND p.ProjectId = CASE WHEN @EntityId IS NULL THEN @StoredProjectId ELSE f.ProjectId END
          AND p.IsDeleted = 0
          AND cr.CanRead = 1;

    RETURN;
END;
GO
