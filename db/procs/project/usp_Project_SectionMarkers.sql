-- usp_Project_SectionMarkers — what each section of one project holds for one reader, for the menu
-- markers. One row per section the reader may read; SectionKey is the menu segment.
--   HasContent  something the reader may see exists (deleted and hidden rows count for nothing).
--   Stamp       milliseconds since 2000 of the latest change made by SOMEONE ELSE to those rows,
--               0 when there is none. The reader's own saves never move it, and neither do writes
--               that leave UpdatedAtUtc alone (renumbering, merges, backfills).
-- Internal deliverables, meetings, risks, notes and reports, and the product descriptions and quality
-- records of a deliverable, count only for a reader who may see Internal records. Every canvas
-- counts, as usp_RequirementCanvas_List lists them all.
-- Access: Viewer on the project. Read only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_SectionMarkers
    @ActorUserId INT,
    @ProjectId   INT
AS
BEGIN
    SET NOCOUNT ON;

    IF @ProjectId IS NULL
        THROW 50004, N'VALIDATION:Project is required', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @SeeInternal BIT =
        (SELECT CanSee FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, 'Internal'));

    DECLARE @Readable TABLE (Module NVARCHAR(50) NOT NULL PRIMARY KEY);
    INSERT INTO @Readable (Module)
    SELECT m.Module
    FROM (VALUES (N'assumptions-constraints'),
                 (N'boards'),
                 (N'bpmn'),
                 (N'checklists'),
                 (N'daily-activities'),
                 (N'decisions'),
                 (N'financials'),
                 (N'governance'),
                 (N'key-deliverables'),
                 (N'keywords'),
                 (N'meetings'),
                 (N'notes'),
                 (N'objectives'),
                 (N'parking-lot'),
                 (N'questions-answers'),
                 (N'requirements'),
                 (N'risks-issues'),
                 (N'stakeholders'),
                 (N'suppliers'),
                 (N'todo-items'),
                 (N'whiteboard')) AS m (Module)
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, m.Module) AS cr
    WHERE cr.CanRead = 1;

    -- To-dos are access-checked row by row, so a reader without them skips that work.
    DECLARE @ReadTodos BIT =
        CASE WHEN EXISTS (SELECT 1 FROM @Readable WHERE Module = N'todo-items') THEN 1 ELSE 0 END;

    SELECT s.SectionKey,
           CAST(CASE WHEN g.Source IS NULL THEN 0 ELSE 1 END AS BIT) AS HasContent,
           ISNULL(g.Stamp, 0) AS Stamp
    FROM (VALUES (N'.', NULL, N'.'),
                 (N'objectives', N'objectives', N'objectives'),
                 (N'requirements', N'requirements', N'requirements'),
                 (N'daily-activities', N'daily-activities', N'daily-activities'),
                 (N'decisions', N'decisions', N'decisions'),
                 (N'assumptions-constraints', N'assumptions-constraints', N'assumptions-constraints'),
                 (N'parking-lot', N'parking-lot', N'parking-lot'),
                 (N'questions-answers', N'questions-answers', N'questions-answers'),
                 (N'governance/stages', N'governance', N'governance/stages'),
                 (N'governance/benefits', N'governance', N'governance/benefits'),
                 (N'governance/lessons', N'governance', N'governance/lessons'),
                 (N'whiteboard', N'whiteboard', N'whiteboard'),
                 (N'bpmn', N'bpmn', N'bpmn'),
                 (N'suppliers', N'suppliers', N'suppliers'),
                 (N'keywords', N'keywords', N'keywords'),
                 (N'checklists', N'checklists', N'checklists'),
                 (N'financials/budget', N'financials', N'financials/budget'),
                 (N'financials/monitoring', N'financials', N'financials/budget'),
                 (N'financials/documents', N'financials', N'financials/documents'),
                 (N'financials/project-math', N'financials', N'financials/project-math'),
                 (N'deliverables', N'key-deliverables', N'deliverables'),
                 (N'deliverables/canvas', N'requirements', N'deliverables/canvas'),
                 (N'boards', N'boards', N'boards'),
                 (N'todos', N'todo-items', N'todos'),
                 (N'risks-issues', N'risks-issues', N'risks-issues'),
                 (N'governance/products', N'governance', N'governance/products'),
                 (N'governance/quality', N'governance', N'governance/quality'),
                 (N'governance/reports', N'governance', N'governance/reports'),
                 (N'meetings', N'meetings', N'meetings'),
                 (N'notes', N'notes', N'notes'),
                 (N'stakeholders', N'stakeholders', N'stakeholders'),
                 (N'stakeholders/matrix', N'stakeholders', N'stakeholders'),
                 (N'responsibility', N'stakeholders', N'responsibility')
         ) AS s (SectionKey, Module, Source)
    LEFT JOIN (
        SELECT x.Source,
               MAX(CASE WHEN x.ChangedBy = @ActorUserId THEN 0
                        ELSE DATEDIFF_BIG(MILLISECOND, '2000-01-01', x.ChangedAt) END) AS Stamp
        FROM (
            SELECT N'.' AS Source, ISNULL(t.UpdatedBy, t.CreatedBy) AS ChangedBy,
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc) AS ChangedAt
            FROM app.Project AS t
            WHERE t.ProjectId = @ProjectId
            UNION ALL
            SELECT N'objectives', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Objective AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'requirements', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Requirement AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'daily-activities', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.DailyActivity AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'decisions', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Decision AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'assumptions-constraints', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.AssumptionConstraint AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'parking-lot', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.ParkingLotItem AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'questions-answers', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.QuestionAnswer AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'governance/stages', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.ProjectStage AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'governance/benefits', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.ProjectBenefit AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'governance/lessons', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Lesson AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'whiteboard', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Whiteboard AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'bpmn', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.BpmnDiagram AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'suppliers', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Supplier AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'keywords', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Keyword AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'checklists', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Checklist AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'checklists', ISNULL(c.UpdatedBy, c.CreatedBy),
                   ISNULL(c.UpdatedAtUtc, c.CreatedAtUtc)
            FROM app.Checklist AS p
            JOIN app.ChecklistItem AS c ON c.ChecklistId = p.ChecklistId AND c.IsDeleted = 0
            WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0
            UNION ALL
            SELECT N'financials/budget', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Financial AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'financials/budget', ISNULL(c.UpdatedBy, c.CreatedBy),
                   ISNULL(c.UpdatedAtUtc, c.CreatedAtUtc)
            FROM app.Financial AS p
            JOIN app.FinancialLine AS c ON c.FinancialId = p.FinancialId AND c.IsDeleted = 0
            WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0
            UNION ALL
            SELECT N'financials/documents', ISNULL(c.UpdatedBy, c.CreatedBy),
                   ISNULL(c.UpdatedAtUtc, c.CreatedAtUtc)
            FROM app.Financial AS p
            JOIN app.FinancialDocument AS c ON c.FinancialId = p.FinancialId AND c.IsDeleted = 0
            WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0
            UNION ALL
            SELECT N'financials/project-math', t.UpdatedByUserId,
                   t.UpdatedAtUtc
            FROM app.ProjectMathState AS t
            WHERE t.ProjectId = @ProjectId
            UNION ALL
            SELECT N'deliverables', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.KeyDeliverable AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0 AND (t.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
            UNION ALL
            SELECT N'deliverables/canvas', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.RequirementCanvas AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'boards', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Board AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'boards', ISNULL(c.UpdatedBy, c.CreatedBy),
                   ISNULL(c.UpdatedAtUtc, c.CreatedAtUtc)
            FROM app.Board AS p
            JOIN app.BoardCard AS c ON c.BoardId = p.BoardId AND c.IsDeleted = 0
            WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0
            UNION ALL
            SELECT N'todos', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.TodoItem AS t
            CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, @ProjectId, t.CreatedBy, t.AssigneePersonId) AS a
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0 AND a.AccessLevel IS NOT NULL
              AND @ReadTodos = 1
            UNION ALL
            SELECT N'risks-issues', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.RiskIssue AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0 AND (t.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
            UNION ALL
            SELECT N'governance/products', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.ProductDescription AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            AND EXISTS (SELECT 1 FROM app.KeyDeliverable AS kd
            WHERE kd.KeyDeliverableId = t.KeyDeliverableId AND (kd.VisibilityScope <> 'Internal' OR @SeeInternal = 1) AND kd.IsDeleted = 0)
            UNION ALL
            SELECT N'governance/quality', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.QualityRecord AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            AND EXISTS (SELECT 1 FROM app.KeyDeliverable AS kd
            WHERE kd.KeyDeliverableId = t.KeyDeliverableId AND (kd.VisibilityScope <> 'Internal' OR @SeeInternal = 1))
            UNION ALL
            SELECT N'governance/reports', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.GovernanceReport AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0 AND (t.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
            UNION ALL
            SELECT N'meetings', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Meeting AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0 AND (t.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
            UNION ALL
            SELECT N'meetings', ISNULL(c.UpdatedBy, c.CreatedBy),
                   ISNULL(c.UpdatedAtUtc, c.CreatedAtUtc)
            FROM app.Meeting AS p
            JOIN app.MeetingActionItem AS c ON c.MeetingId = p.MeetingId AND c.IsDeleted = 0
            WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0 AND (p.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
            UNION ALL
            SELECT N'notes', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Note AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0 AND (t.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
            UNION ALL
            SELECT N'notes', ISNULL(c.UpdatedBy, c.CreatedBy),
                   ISNULL(c.UpdatedAtUtc, c.CreatedAtUtc)
            FROM app.Note AS p
            JOIN app.NoteTab AS c ON c.NoteId = p.NoteId AND c.IsDeleted = 0
            WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0 AND (p.VisibilityScope <> 'Internal' OR @SeeInternal = 1)
            UNION ALL
            SELECT N'stakeholders', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.Stakeholder AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'responsibility', ISNULL(t.UpdatedBy, t.CreatedBy),
                   ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc)
            FROM app.ResponsibilityMatrix AS t
            WHERE t.ProjectId = @ProjectId AND t.IsDeleted = 0
            UNION ALL
            SELECT N'responsibility', ISNULL(c.UpdatedBy, c.CreatedBy),
                   ISNULL(c.UpdatedAtUtc, c.CreatedAtUtc)
            FROM app.ResponsibilityMatrix AS p
            JOIN app.ResponsibilityAssignment AS c ON c.ResponsibilityMatrixId = p.ResponsibilityMatrixId
            WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0
        ) AS x
        GROUP BY x.Source
    ) AS g ON g.Source = s.Source
    WHERE s.Module IS NULL
       OR EXISTS (SELECT 1 FROM @Readable AS r WHERE r.Module = s.Module);
END;
GO
