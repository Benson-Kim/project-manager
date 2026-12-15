-- 144_stage_tolerance_escalation.sql — an escalation rule that watches a project's stages:
--   stage_outside_tolerance    a stage whose tolerance reading is Red, or which needs an exception
--                              report. The reading itself is worked out by the app's tolerance
--                              calculation; the rule carries no threshold of its own.
-- Rebuilds CK_EscalationRule_RuleKind with the new kind. Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.EscalationRule', N'U') IS NOT NULL
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_EscalationRule_RuleKind'
                 AND parent_object_id = OBJECT_ID(N'app.EscalationRule'))
        ALTER TABLE app.EscalationRule DROP CONSTRAINT CK_EscalationRule_RuleKind;

    ALTER TABLE app.EscalationRule WITH CHECK
        ADD CONSTRAINT CK_EscalationRule_RuleKind CHECK (RuleKind IN (
            N'milestone_overdue', N'deliverable_due_soon', N'supplier_contract_expiring',
            N'budget_threshold', N'meeting_action_overdue', N'risk_overdue', N'board_card_overdue',
            N'stage_outside_tolerance'));
END
GO
