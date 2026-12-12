-- 129_pmo_audit_and_orphan_cleanup.sql:
--   1. Add ProjectId and EntityDisplayName to audit.AuditLog + filtered IX_AuditLog_Project.
--   2. Idempotently backfill historical ProjectId & EntityDisplayName from existing project tables
--      so per-project Audit History renders historical records cleanly (read-only/append-only procs
--      never mutate audit.AuditLog).
--   3. Explicitly retire and drop unused module #3 IT Resource / Existing System Interface tables
--      (procs dropped in 100) and unused ProjectLock / ProjectUnlock / ProjectUnlockAttempt tables
--      (084) replaced by per-section read overrides + VisibilityScope.
-- Additive/idempotent: safe to re-run.
USE ProjectManager;
GO

IF COL_LENGTH(N'audit.AuditLog', N'ProjectId') IS NULL
BEGIN
    ALTER TABLE audit.AuditLog
        ADD ProjectId INT NULL;
END;
GO

IF COL_LENGTH(N'audit.AuditLog', N'EntityDisplayName') IS NULL
BEGIN
    ALTER TABLE audit.AuditLog
        ADD EntityDisplayName NVARCHAR(255) NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_AuditLog_Project'
      AND object_id = OBJECT_ID(N'audit.AuditLog')
)
BEGIN
    CREATE INDEX IX_AuditLog_Project
        ON audit.AuditLog (ProjectId, OccurredAtUtc DESC, AuditLogId DESC)
        INCLUDE (Action, EntityName, EntityId, ActorUserId, EntityDisplayName)
        WHERE ProjectId IS NOT NULL;
END;
GO

-- Historical backfill (only touches rows where ProjectId IS NULL; excludes auth/system rows).
UPDATE a
SET a.ProjectId = p.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(p.ProjectName, 255))
FROM audit.AuditLog a
JOIN app.Project p ON p.ProjectId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Project';

UPDATE a
SET a.ProjectId = pa.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(pa.PersonName, 255))
FROM audit.AuditLog a
JOIN app.ProjectAssignee pa ON pa.ProjectAssigneeId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.ProjectAssignee' AND a.Action = N'Create';

UPDATE a
SET a.ProjectId = p.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(p.ProjectName, 255))
FROM audit.AuditLog a
JOIN app.Project p ON p.ProjectId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.ProjectAssignee' AND a.Action = N'Set';

UPDATE a
SET a.ProjectId = TRY_CAST(LEFT(a.EntityId, CHARINDEX(N':', a.EntityId + N':') - 1) AS INT)
FROM audit.AuditLog a
WHERE a.ProjectId IS NULL
  AND a.EntityName = N'app.ProjectPermissionOverride'
  AND TRY_CAST(LEFT(a.EntityId, CHARINDEX(N':', a.EntityId + N':') - 1) AS INT) IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.KeyRequirement, 255))
FROM audit.AuditLog a
JOIN app.KeyDeliverable e ON e.KeyDeliverableId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.KeyDeliverable' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.Requirement, 255))
FROM audit.AuditLog a
JOIN app.Requirement e ON e.RequirementId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Requirement';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Name], 255))
FROM audit.AuditLog a
JOIN app.Board e ON e.BoardId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Board' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = b.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(c.[Name], 255))
FROM audit.AuditLog a
JOIN app.BoardColumn c ON c.BoardColumnId = TRY_CAST(a.EntityId AS INT)
JOIN app.Board b ON b.BoardId = c.BoardId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.BoardColumn' AND b.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = b.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(ph.[Name], 255))
FROM audit.AuditLog a
JOIN app.BoardPhase ph ON ph.BoardPhaseId = TRY_CAST(a.EntityId AS INT)
JOIN app.Board b ON b.BoardId = ph.BoardId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.BoardPhase' AND b.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = b.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(sp.[Name], 255))
FROM audit.AuditLog a
JOIN app.BoardSprint sp ON sp.BoardSprintId = TRY_CAST(a.EntityId AS INT)
JOIN app.Board b ON b.BoardId = sp.BoardId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.BoardSprint' AND b.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = b.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(c.Title, 255))
FROM audit.AuditLog a
JOIN app.BoardCard c ON c.BoardCardId = TRY_CAST(a.EntityId AS INT)
JOIN app.Board b ON b.BoardId = c.BoardId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.BoardCard' AND b.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Name], 255))
FROM audit.AuditLog a
JOIN app.Checklist e ON e.ChecklistId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Checklist';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Name], 255))
FROM audit.AuditLog a
JOIN app.ChecklistColumn e ON e.ChecklistColumnId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.ChecklistColumn';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.Title, 255))
FROM audit.AuditLog a
JOIN app.ChecklistItem e ON e.ChecklistItemId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.ChecklistItem';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.Title, 255))
FROM audit.AuditLog a
JOIN app.Note e ON e.NoteId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Note' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.Title, 255))
FROM audit.AuditLog a
JOIN app.Notebook e ON e.NotebookId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Notebook' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = n.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(ns.Title, 255))
FROM audit.AuditLog a
JOIN app.NoteSection ns ON ns.NoteSectionId = TRY_CAST(a.EntityId AS INT)
JOIN app.Note n ON n.NoteId = ns.NoteId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.NoteSection' AND n.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = n.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(nt.Title, 255))
FROM audit.AuditLog a
JOIN app.NoteTab nt ON nt.NoteTabId = TRY_CAST(a.EntityId AS INT)
JOIN app.Note n ON n.NoteId = nt.NoteId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.NoteTab' AND n.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.Subject, 255))
FROM audit.AuditLog a
JOIN app.Meeting e ON e.MeetingId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Meeting';

UPDATE a
SET a.ProjectId = m.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(ai.AgendaItem, 255))
FROM audit.AuditLog a
JOIN app.MeetingAgendaItem ai ON ai.MeetingAgendaItemId = TRY_CAST(a.EntityId AS INT)
JOIN app.Meeting m ON m.MeetingId = ai.MeetingId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.MeetingAgendaItem';

UPDATE a
SET a.ProjectId = m.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(dp.DiscussionPoint, 255))
FROM audit.AuditLog a
JOIN app.MeetingDiscussionPoint dp ON dp.MeetingDiscussionPointId = TRY_CAST(a.EntityId AS INT)
JOIN app.MeetingAgendaItem ai ON ai.MeetingAgendaItemId = dp.AgendaItemId
JOIN app.Meeting m ON m.MeetingId = ai.MeetingId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.MeetingDiscussionPoint';

UPDATE a
SET a.ProjectId = m.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(act.[Action], 255))
FROM audit.AuditLog a
JOIN app.MeetingActionItem act ON act.MeetingActionItemId = TRY_CAST(a.EntityId AS INT)
LEFT JOIN app.MeetingDiscussionPoint dp ON dp.MeetingDiscussionPointId = act.DiscussionPointId
LEFT JOIN app.MeetingAgendaItem ai ON ai.MeetingAgendaItemId = COALESCE(act.AgendaItemId, dp.AgendaItemId)
JOIN app.Meeting m ON m.MeetingId = COALESCE(act.MeetingId, ai.MeetingId)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.MeetingActionItem';

UPDATE a
SET a.ProjectId = m.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(fu.FollowUp, 255))
FROM audit.AuditLog a
JOIN app.MeetingActionFollowUp fu ON fu.MeetingActionFollowUpId = TRY_CAST(a.EntityId AS INT)
JOIN app.MeetingActionItem act ON act.MeetingActionItemId = fu.MeetingActionItemId
LEFT JOIN app.MeetingDiscussionPoint dp ON dp.MeetingDiscussionPointId = act.DiscussionPointId
LEFT JOIN app.MeetingAgendaItem ai ON ai.MeetingAgendaItemId = COALESCE(act.AgendaItemId, dp.AgendaItemId)
JOIN app.Meeting m ON m.MeetingId = COALESCE(act.MeetingId, ai.MeetingId)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.MeetingActionFollowUp';

UPDATE a
SET a.ProjectId = m.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(ms.Title, 255))
FROM audit.AuditLog a
JOIN app.MeetingMinutesSection ms ON ms.MeetingMinutesSectionId = TRY_CAST(a.EntityId AS INT)
JOIN app.Meeting m ON m.MeetingId = ms.MeetingId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.MeetingMinutesSection';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.Title, 255))
FROM audit.AuditLog a
JOIN app.Decision e ON e.DecisionId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Decision';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Description], 255))
FROM audit.AuditLog a
JOIN app.RiskIssue e ON e.RiskIssueId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.RiskIssue';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Description], 255))
FROM audit.AuditLog a
JOIN app.AssumptionConstraint e ON e.AssumptionConstraintId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.AssumptionConstraint';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.ObjectiveText, 255))
FROM audit.AuditLog a
JOIN app.Objective e ON e.ObjectiveId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Objective';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.ParkingLotItem, 255))
FROM audit.AuditLog a
JOIN app.ParkingLotItem e ON e.ParkingLotItemId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.ParkingLotItem';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.Question, 255))
FROM audit.AuditLog a
JOIN app.QuestionAnswer e ON e.QuestionAnswerId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.QuestionAnswer' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(COALESCE(e.Task, e.MyActivity), 255))
FROM audit.AuditLog a
JOIN app.DailyActivity e ON e.DailyActivityId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.DailyActivity' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.TodoItem, 255))
FROM audit.AuditLog a
JOIN app.TodoItem e ON e.TodoItemId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.TodoItem' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(CONCAT(e.FirstName, N' ', e.LastName), 255))
FROM audit.AuditLog a
JOIN app.Stakeholder e ON e.StakeholderId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Stakeholder';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.SupplierName, 255))
FROM audit.AuditLog a
JOIN app.Supplier e ON e.SupplierId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Supplier';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Keyword], 255))
FROM audit.AuditLog a
JOIN app.Keyword e ON e.KeywordId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Keyword' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(COALESCE(e.Title, e.BudgetEnvelope), 255))
FROM audit.AuditLog a
JOIN app.Financial e ON e.FinancialId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Financial';

UPDATE a
SET a.ProjectId = f.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(fl.[Description], 255))
FROM audit.AuditLog a
JOIN app.FinancialLine fl ON fl.FinancialLineId = TRY_CAST(a.EntityId AS INT)
JOIN app.Financial f ON f.FinancialId = fl.FinancialId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.FinancialLine';

UPDATE a
SET a.ProjectId = f.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(COALESCE(ft.Reference, ft.[Description]), 255))
FROM audit.AuditLog a
JOIN app.FinancialTransaction ft ON ft.FinancialTransactionId = TRY_CAST(a.EntityId AS INT)
JOIN app.FinancialLine fl ON fl.FinancialLineId = ft.FinancialLineId
JOIN app.Financial f ON f.FinancialId = fl.FinancialId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.FinancialTransaction';

UPDATE a
SET a.ProjectId = f.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(fd.[Name], 255))
FROM audit.AuditLog a
JOIN app.FinancialDocument fd ON fd.FinancialDocumentId = TRY_CAST(a.EntityId AS INT)
JOIN app.Financial f ON f.FinancialId = fd.FinancialId
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.FinancialDocument';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Name], 255))
FROM audit.AuditLog a
JOIN app.BpmnDiagram e ON e.BpmnDiagramId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.BpmnDiagram';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Name], 255))
FROM audit.AuditLog a
JOIN app.Whiteboard e ON e.WhiteboardId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.Whiteboard' AND e.ProjectId IS NOT NULL;

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Name], 255))
FROM audit.AuditLog a
JOIN app.RequirementCanvas e ON e.RequirementCanvasId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.RequirementCanvas';

UPDATE a
SET a.ProjectId = e.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(e.[Name], 255))
FROM audit.AuditLog a
JOIN app.ResponsibilityMatrix e ON e.ResponsibilityMatrixId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.ResponsibilityMatrix';

UPDATE a
SET a.ProjectId = f.ProjectId,
    a.EntityDisplayName = COALESCE(a.EntityDisplayName, LEFT(f.FileName, 255))
FROM audit.AuditLog a
JOIN app.FileAttachment f ON f.FileAttachmentId = TRY_CAST(a.EntityId AS INT)
WHERE a.ProjectId IS NULL AND a.EntityName = N'app.FileAttachment' AND f.ProjectId IS NOT NULL;
GO

-- Retire unused orphan schema tables.
DROP TABLE IF EXISTS app.ItResourceItem;
DROP TABLE IF EXISTS app.ItResourceCategory;
DROP TABLE IF EXISTS app.ExistingSystemInterface;
DROP TABLE IF EXISTS app.ProjectUnlockAttempt;
DROP TABLE IF EXISTS app.ProjectUnlock;
DROP TABLE IF EXISTS app.ProjectLock;
GO
