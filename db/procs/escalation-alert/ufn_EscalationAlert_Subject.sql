-- ufn_EscalationAlert_Subject — what an escalation alert points at, read live (ADR-0091): the
-- section whose read permission covers it and its current visibility. No row when the record (or
-- the meeting an action belongs to) is gone, so an alert about a deleted record drops out of the
-- reader's list.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_EscalationAlert_Subject
(
    @EntityName NVARCHAR(50),
    @EntityId   INT
)
RETURNS TABLE
AS
RETURN
    SELECT CAST(N'key-deliverables' AS NVARCHAR(50)) AS Module, kd.VisibilityScope
    FROM app.KeyDeliverable AS kd
    WHERE @EntityName = N'key-deliverable' AND kd.KeyDeliverableId = @EntityId AND kd.IsDeleted = 0
    UNION ALL
    SELECT N'suppliers', CAST('Shared' AS VARCHAR(10))
    FROM app.Supplier AS sp
    WHERE @EntityName = N'supplier' AND sp.SupplierId = @EntityId AND sp.IsDeleted = 0
    UNION ALL
    SELECT N'financials', CAST('Shared' AS VARCHAR(10))
    FROM app.Project AS p
    WHERE @EntityName = N'project' AND p.ProjectId = @EntityId AND p.IsDeleted = 0
    UNION ALL
    SELECT N'meetings', m.VisibilityScope
    FROM app.MeetingActionItem AS ai
    LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = ai.DiscussionPointId
    LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = COALESCE(ai.AgendaItemId, dp.AgendaItemId)
    JOIN app.Meeting AS m ON m.MeetingId = COALESCE(ai.MeetingId, ag.MeetingId) AND m.IsDeleted = 0
    WHERE @EntityName = N'meeting-action-item' AND ai.MeetingActionItemId = @EntityId AND ai.IsDeleted = 0
    UNION ALL
    SELECT N'risks-issues', ri.VisibilityScope
    FROM app.RiskIssue AS ri
    WHERE @EntityName = N'risk-issue' AND ri.RiskIssueId = @EntityId AND ri.IsDeleted = 0
    UNION ALL
    SELECT N'boards', CAST('Shared' AS VARCHAR(10))
    FROM app.BoardCard AS c
    JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.IsDeleted = 0
    WHERE @EntityName = N'board-card' AND c.BoardCardId = @EntityId AND c.IsDeleted = 0;
GO
