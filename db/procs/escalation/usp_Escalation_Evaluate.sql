-- usp_Escalation_Evaluate — the system run that raises escalation alerts (ADR-0091). Set-based over
-- every live project (or only @ProjectId) and every rule a Manager turned on:
--   milestone_overdue          a milestone not Completed, its deadline more than ThresholdDays ago;
--   deliverable_due_soon       a deliverable not Completed, its deadline within ThresholdDays;
--   supplier_contract_expiring a supplier contract ending within ThresholdDays;
--   budget_threshold           spend at or above ThresholdPct of the authorised budget, read from
--                              dbo.ufn_Project_HealthMetrics (the one budget formula);
--   meeting_action_overdue     an action not completed, due more than ThresholdDays ago;
--   risk_overdue               a risk or issue not Closed, due more than ThresholdDays ago;
--   board_card_overdue         a card outside a done column, due more than ThresholdDays ago;
--   stage_outside_tolerance    a stage the caller read as Red or needing an exception (@StageBreaches).
-- Cancelled deliverables never escalate. Recipients: the project's Managers and the item's
-- assigned people who have an account; each must be active, reach the project, read the item's
-- section and see its visibility. One alert per rule, record, dedupe key (the due date, or the
-- threshold) and recipient: running again raises nothing new. @Today defaults to today in UTC.
-- No actor: audited once per project that got new alerts. Answers with the alerts raised.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Escalation_Evaluate
    @ProjectId     INT           = NULL,
    @Today         DATE          = NULL,
    @StageBreaches NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Today = ISNULL(@Today, CAST(SYSUTCDATETIME() AS DATE));

    IF @StageBreaches IS NOT NULL AND ISJSON(@StageBreaches) = 0
        THROW 50004, N'VALIDATION:Stage readings are not valid', 1;

    DECLARE @Candidates TABLE (
        CandidateId      INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
        EscalationRuleId INT           NOT NULL,
        ProjectId        INT           NOT NULL,
        RuleKind         NVARCHAR(40)  NOT NULL,
        EntityName       NVARCHAR(50)  NOT NULL,
        EntityId         INT           NOT NULL,
        AssignmentEntity NVARCHAR(100) NULL,
        AssigneeUserId   INT           NULL,
        DedupeKey        NVARCHAR(100) NOT NULL,
        Title            NVARCHAR(300) NOT NULL,
        Module           NVARCHAR(50)  NOT NULL,
        VisibilityScope  VARCHAR(10)   NOT NULL
    );

    DECLARE @Rules TABLE (
        EscalationRuleId INT           NOT NULL PRIMARY KEY,
        ProjectId        INT           NOT NULL,
        RuleKind         NVARCHAR(40)  NOT NULL,
        ThresholdDays    INT           NULL,
        ThresholdPct     DECIMAL(5, 2) NULL
    );
    INSERT INTO @Rules (EscalationRuleId, ProjectId, RuleKind, ThresholdDays, ThresholdPct)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, ISNULL(r.ThresholdDays, 0), r.ThresholdPct
    FROM app.EscalationRule AS r
    JOIN app.Project AS p ON p.ProjectId = r.ProjectId AND p.IsDeleted = 0
    WHERE r.IsEnabled = 1
      AND (@ProjectId IS NULL OR r.ProjectId = @ProjectId);

    INSERT INTO @Candidates (EscalationRuleId, ProjectId, RuleKind, EntityName, EntityId, AssignmentEntity,
                             AssigneeUserId, DedupeKey, Title, Module, VisibilityScope)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, N'key-deliverable', kd.KeyDeliverableId,
           N'app.KeyDeliverable', NULL,
           CONVERT(NVARCHAR(10), CAST(kd.Deadline AS DATE), 23),
           LEFT(CASE r.RuleKind WHEN N'milestone_overdue' THEN N'Milestone overdue: '
                                ELSE N'Deliverable due soon: ' END
                + COALESCE(NULLIF(LTRIM(RTRIM(kd.KeyRequirement)), N''), N'#' + CAST(kd.KeyDeliverableId AS NVARCHAR(12))), 300),
           N'key-deliverables', kd.VisibilityScope
    FROM @Rules AS r
    JOIN app.KeyDeliverable AS kd ON kd.ProjectId = r.ProjectId AND kd.IsDeleted = 0
    WHERE kd.Deadline IS NOT NULL
      AND ISNULL(kd.[Status], N'') NOT IN (N'Completed', N'Cancelled')
      AND ISNULL(kd.PercentComplete, 0) < 100
      AND ((r.RuleKind = N'milestone_overdue' AND kd.IsMilestone = 1
            AND CAST(kd.Deadline AS DATE) < DATEADD(DAY, -r.ThresholdDays, @Today))
           OR (r.RuleKind = N'deliverable_due_soon' AND kd.IsMilestone = 0
               AND CAST(kd.Deadline AS DATE) BETWEEN @Today AND DATEADD(DAY, r.ThresholdDays, @Today)));

    INSERT INTO @Candidates (EscalationRuleId, ProjectId, RuleKind, EntityName, EntityId, AssignmentEntity,
                             AssigneeUserId, DedupeKey, Title, Module, VisibilityScope)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, N'supplier', sp.SupplierId, NULL, NULL,
           CONVERT(NVARCHAR(10), CAST(sp.ContractEndDate AS DATE), 23),
           LEFT(N'Supplier contract ending: '
                + COALESCE(NULLIF(LTRIM(RTRIM(sp.SupplierName)), N''), N'#' + CAST(sp.SupplierId AS NVARCHAR(12))), 300),
           N'suppliers', 'Shared'
    FROM @Rules AS r
    JOIN app.Supplier AS sp ON sp.ProjectId = r.ProjectId AND sp.IsDeleted = 0
    WHERE r.RuleKind = N'supplier_contract_expiring'
      AND sp.ContractEndDate IS NOT NULL
      AND CAST(sp.ContractEndDate AS DATE) BETWEEN @Today AND DATEADD(DAY, r.ThresholdDays, @Today);

    INSERT INTO @Candidates (EscalationRuleId, ProjectId, RuleKind, EntityName, EntityId, AssignmentEntity,
                             AssigneeUserId, DedupeKey, Title, Module, VisibilityScope)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, N'project', p.ProjectId, NULL, NULL,
           N'pct:' + CONVERT(NVARCHAR(10), r.ThresholdPct),
           LEFT(N'Budget ' + CONVERT(NVARCHAR(10), CAST(r.ThresholdPct AS DECIMAL(6, 0))) + N'% spent: '
                + COALESCE(NULLIF(LTRIM(RTRIM(p.ProjectName)), N''), N'#' + CAST(p.ProjectId AS NVARCHAR(12))), 300),
           N'financials', 'Shared'
    FROM @Rules AS r
    JOIN app.Project AS p ON p.ProjectId = r.ProjectId
    CROSS APPLY dbo.ufn_Project_HealthMetrics(N'Admin', NULL, r.ProjectId, @Today, 0) AS hm
    WHERE r.RuleKind = N'budget_threshold'
      AND r.ThresholdPct IS NOT NULL
      AND hm.BurnPct >= r.ThresholdPct;

    INSERT INTO @Candidates (EscalationRuleId, ProjectId, RuleKind, EntityName, EntityId, AssignmentEntity,
                             AssigneeUserId, DedupeKey, Title, Module, VisibilityScope)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, N'meeting-action-item', ai.MeetingActionItemId,
           N'app.MeetingActionItem', NULL,
           CONVERT(NVARCHAR(10), CAST(ai.DueDate AS DATE), 23),
           LEFT(N'Meeting action overdue: '
                + COALESCE(NULLIF(LTRIM(RTRIM(LEFT(ai.[Action], 300))), N''), N'#' + CAST(ai.MeetingActionItemId AS NVARCHAR(12))), 300),
           N'meetings', m.VisibilityScope
    FROM @Rules AS r
    JOIN app.MeetingActionItem AS ai ON ai.IsDeleted = 0 AND ai.DueDate IS NOT NULL
    LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = ai.DiscussionPointId
    LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = COALESCE(ai.AgendaItemId, dp.AgendaItemId)
    JOIN app.Meeting AS m
      ON m.MeetingId = COALESCE(ai.MeetingId, ag.MeetingId) AND m.ProjectId = r.ProjectId AND m.IsDeleted = 0
    WHERE r.RuleKind = N'meeting_action_overdue'
      AND ai.[Status] <> 'completed'
      AND CAST(ai.DueDate AS DATE) < DATEADD(DAY, -r.ThresholdDays, @Today);

    INSERT INTO @Candidates (EscalationRuleId, ProjectId, RuleKind, EntityName, EntityId, AssignmentEntity,
                             AssigneeUserId, DedupeKey, Title, Module, VisibilityScope)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, N'risk-issue', ri.RiskIssueId, N'app.RiskIssue', NULL,
           CONVERT(NVARCHAR(10), CAST(ri.DueDate AS DATE), 23),
           LEFT(N'Risk or issue overdue: '
                + COALESCE(txt.[Text], N'#' + CAST(ri.RiskIssueId AS NVARCHAR(12))), 300),
           N'risks-issues', ri.VisibilityScope
    FROM @Rules AS r
    JOIN app.RiskIssue AS ri ON ri.ProjectId = r.ProjectId AND ri.IsDeleted = 0
    CROSS APPLY dbo.ufn_SearchDocument_Text(ri.[Description], 1, 250) AS txt
    WHERE r.RuleKind = N'risk_overdue'
      AND ri.DueDate IS NOT NULL
      AND ISNULL(ri.[Status], N'') <> N'Closed'
      AND CAST(ri.DueDate AS DATE) < DATEADD(DAY, -r.ThresholdDays, @Today);

    INSERT INTO @Candidates (EscalationRuleId, ProjectId, RuleKind, EntityName, EntityId, AssignmentEntity,
                             AssigneeUserId, DedupeKey, Title, Module, VisibilityScope)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, N'board-card', c.BoardCardId, N'app.BoardCard',
           c.AssigneeUserId,
           CONVERT(NVARCHAR(10), c.DueDate, 23),
           LEFT(N'Card overdue: '
                + COALESCE(NULLIF(LTRIM(RTRIM(c.Title)), N''), N'#' + CAST(c.BoardCardId AS NVARCHAR(12))), 300),
           N'boards', 'Shared'
    FROM @Rules AS r
    JOIN app.Board AS b ON b.ProjectId = r.ProjectId AND b.IsDeleted = 0
    JOIN app.BoardCard AS c ON c.BoardId = b.BoardId AND c.IsDeleted = 0
    JOIN app.BoardColumn AS col ON col.BoardColumnId = c.BoardColumnId
    WHERE r.RuleKind = N'board_card_overdue'
      AND c.DueDate IS NOT NULL
      AND col.Category <> 'done'
      AND c.DueDate < DATEADD(DAY, -r.ThresholdDays, @Today);

    -- The stage readings come from the caller, which holds the one tolerance formula; only the stage
    -- and the reading are taken from it. The stage must be live, on the rule's project and carry a
    -- tolerance. The key holds the reading and when the tolerance was last set, so a stage brought
    -- back with new tolerances (an exception plan) escalates again if it breaks them.
    INSERT INTO @Candidates (EscalationRuleId, ProjectId, RuleKind, EntityName, EntityId, AssignmentEntity,
                             AssigneeUserId, DedupeKey, Title, Module, VisibilityScope)
    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, N'project-stage', s.StageId, NULL, NULL,
           b.Reading + N':' + CONVERT(NVARCHAR(30), tol.SetAtUtc, 126),
           LEFT(N'Stage near or over tolerance: '
                + COALESCE(NULLIF(LTRIM(RTRIM(s.[Name])), N''), N'#' + CAST(s.StageNumber AS NVARCHAR(12))), 300),
           N'governance', 'Shared'
    FROM @Rules AS r
    JOIN (SELECT j.StageId, MIN(j.Reading) AS Reading
          FROM OPENJSON(@StageBreaches) WITH (StageId INT '$.stageId', Reading NVARCHAR(20) '$.reading') AS j
          WHERE j.Reading IN (N'exception', N'red')
          GROUP BY j.StageId) AS b ON 1 = 1
    JOIN app.ProjectStage AS s ON s.StageId = b.StageId AND s.ProjectId = r.ProjectId AND s.IsDeleted = 0
    CROSS APPLY (SELECT MAX(COALESCE(t.UpdatedAtUtc, t.CreatedAtUtc)) AS SetAtUtc
                 FROM app.Tolerance AS t
                 WHERE t.StageId = s.StageId AND t.IsDeleted = 0 AND t.KeyDeliverableId IS NULL) AS tol
    WHERE r.RuleKind = N'stage_outside_tolerance'
      AND tol.SetAtUtc IS NOT NULL;

    IF NOT EXISTS (SELECT 1 FROM @Candidates)
    BEGIN
        SELECT CAST(NULL AS BIGINT) AS EscalationAlertId, CAST(NULL AS INT) AS ProjectId,
               CAST(NULL AS INT) AS RecipientUserId, CAST(NULL AS NVARCHAR(40)) AS RuleKind,
               CAST(NULL AS NVARCHAR(50)) AS EntityName, CAST(NULL AS INT) AS EntityId,
               CAST(NULL AS NVARCHAR(300)) AS Title, CAST(NULL AS DATETIME2) AS RaisedAtUtc
        WHERE 1 = 0;
        RETURN;
    END;

    DECLARE @Recipients TABLE (
        CandidateId INT NOT NULL,
        UserId      INT NOT NULL,
        PRIMARY KEY (CandidateId, UserId)
    );
    INSERT INTO @Recipients (CandidateId, UserId)
    SELECT c.CandidateId, pa.UserId
    FROM @Candidates AS c
    JOIN app.ProjectAssignee AS pa
      ON pa.ProjectId = c.ProjectId AND pa.IsDeleted = 0 AND pa.AccessLevel = N'Manager' AND pa.UserId IS NOT NULL
    UNION
    SELECT c.CandidateId, pe.UserId
    FROM @Candidates AS c
    JOIN app.Assignment AS a ON a.EntityName = c.AssignmentEntity AND a.EntityId = c.EntityId AND a.IsDeleted = 0
    JOIN app.Person AS pe ON pe.PersonId = a.PersonId AND pe.IsDeleted = 0 AND pe.UserId IS NOT NULL
    UNION
    SELECT c.CandidateId, c.AssigneeUserId
    FROM @Candidates AS c
    WHERE c.AssigneeUserId IS NOT NULL;

    DECLARE @Raised TABLE (
        EscalationAlertId BIGINT        NOT NULL PRIMARY KEY,
        EscalationRuleId  INT           NOT NULL,
        ProjectId         INT           NOT NULL,
        RecipientUserId   INT           NOT NULL,
        EntityName        NVARCHAR(50)  NOT NULL,
        EntityId          INT           NOT NULL,
        Title             NVARCHAR(300) NOT NULL,
        RaisedAtUtc       DATETIME2     NOT NULL
    );

    BEGIN TRAN;

    DECLARE @Lock INT;
    EXEC @Lock = sp_getapplock @Resource = N'escalation-evaluate', @LockMode = 'Exclusive',
                               @LockOwner = 'Transaction', @LockTimeout = 15000;
    IF @Lock < 0
        THROW 50999, N'INTERNAL:Escalations are being evaluated already', 1;

    INSERT INTO app.EscalationAlert (EscalationRuleId, ProjectId, RecipientUserId, EntityName, EntityId, DedupeKey, Title)
    OUTPUT inserted.EscalationAlertId, inserted.EscalationRuleId, inserted.ProjectId, inserted.RecipientUserId,
           inserted.EntityName, inserted.EntityId, inserted.Title, inserted.RaisedAtUtc
    INTO @Raised (EscalationAlertId, EscalationRuleId, ProjectId, RecipientUserId, EntityName, EntityId, Title, RaisedAtUtc)
    SELECT c.EscalationRuleId, c.ProjectId, rc.UserId, c.EntityName, c.EntityId, c.DedupeKey, c.Title
    FROM @Candidates AS c
    JOIN @Recipients AS rc ON rc.CandidateId = c.CandidateId
    JOIN auth.[User] AS u ON u.UserId = rc.UserId AND u.IsActive = 1 AND u.IsDeleted = 0
    JOIN auth.Role AS ro ON ro.RoleId = u.RoleId
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(ro.Name, u.UserId, c.ProjectId, 0) AS acc
    CROSS APPLY dbo.ufn_Permission_CanRead(ro.Name, u.UserId, c.ProjectId, c.Module) AS cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(ro.Name, u.UserId, c.ProjectId, c.VisibilityScope) AS vis
    WHERE acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND vis.CanSee = 1
      AND (c.RuleKind <> N'budget_threshold'
           OR EXISTS (SELECT 1
                      FROM dbo.ufn_Permission_CanRead(ro.Name, u.UserId, c.ProjectId, N'financial-tax-invoices') AS tx
                      WHERE tx.CanRead = 1))
      AND NOT EXISTS (SELECT 1
                      FROM app.EscalationAlert AS ea WITH (UPDLOCK, HOLDLOCK)
                      WHERE ea.EscalationRuleId = c.EscalationRuleId
                        AND ea.EntityName = c.EntityName
                        AND ea.EntityId = c.EntityId
                        AND ea.DedupeKey = c.DedupeKey
                        AND ea.RecipientUserId = rc.UserId);

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    SELECT NULL, x.ProjectId, N'Escalate', N'app.EscalationAlert', CAST(x.ProjectId AS NVARCHAR(64)),
           NULLIF(LEFT(LTRIM(RTRIM(p.ProjectName)), 255), N''),
           CONCAT(N'{"Raised":', x.Raised, N'}')
    FROM (SELECT ProjectId, COUNT(*) AS Raised FROM @Raised GROUP BY ProjectId) AS x
    JOIN app.Project AS p ON p.ProjectId = x.ProjectId;

    COMMIT;

    SELECT x.EscalationAlertId, x.ProjectId, x.RecipientUserId, r.RuleKind, x.EntityName, x.EntityId, x.Title,
           x.RaisedAtUtc
    FROM @Raised AS x
    JOIN app.EscalationRule AS r ON r.EscalationRuleId = x.EscalationRuleId
    ORDER BY x.RecipientUserId, x.EscalationAlertId;
END;
GO
