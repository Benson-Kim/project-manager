-- usp_EscalationRule_List — the project's escalation settings, one row per kind (ADR-0091). A kind
-- the project never set comes back off (IsEnabled 0, EscalationRuleId and RowVer NULL) with its
-- suggested threshold, so turning it on is one save.
--   milestone_overdue, meeting_action_overdue, risk_overdue, board_card_overdue: ThresholdDays =
--     days past the due date before it escalates (default 0);
--   deliverable_due_soon: days before the deadline (default 3);
--   supplier_contract_expiring: days before the contract ends (default 30);
--   budget_threshold: ThresholdPct = share of the authorised budget spent (default 90);
--   stage_outside_tolerance: no threshold; each stage's own tolerances decide.
-- Access: Viewer on the project. Read only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_EscalationRule_List
    @ActorUserId INT,
    @ProjectId   INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @AllowProjectless = 0;

    SELECT r.EscalationRuleId,
           @ProjectId AS ProjectId,
           k.RuleKind,
           CAST(ISNULL(r.IsEnabled, 0) AS BIT) AS IsEnabled,
           CASE WHEN r.EscalationRuleId IS NULL THEN k.DefaultDays ELSE r.ThresholdDays END AS ThresholdDays,
           CASE WHEN r.EscalationRuleId IS NULL THEN k.DefaultPct ELSE r.ThresholdPct END AS ThresholdPct,
           CAST(r.RowVer AS BIGINT) AS RowVer
    FROM (VALUES (1, N'milestone_overdue',          0,    CAST(NULL AS DECIMAL(5, 2))),
                 (2, N'deliverable_due_soon',       3,    NULL),
                 (3, N'supplier_contract_expiring', 30,   NULL),
                 (4, N'budget_threshold',           NULL, CAST(90 AS DECIMAL(5, 2))),
                 (5, N'meeting_action_overdue',     0,    NULL),
                 (6, N'risk_overdue',               0,    NULL),
                 (7, N'board_card_overdue',         0,    NULL),
                 (8, N'stage_outside_tolerance',    NULL, NULL)) AS k (SortOrder, RuleKind, DefaultDays, DefaultPct)
    LEFT JOIN app.EscalationRule AS r ON r.ProjectId = @ProjectId AND r.RuleKind = k.RuleKind
    ORDER BY k.SortOrder;
END;
GO
