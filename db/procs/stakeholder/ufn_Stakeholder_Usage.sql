-- ufn_Stakeholder_Usage — the open work one stakeholder row still holds, per register (ADR-0083):
-- deliverable assignees, meeting actions and follow-ups, checklist items, requirement and decision
-- owners, parking lot items. Work already done is history and is not counted, so removing someone
-- never asks to rewrite what they finished. Read from dbo.ufn_Assignment_Source, the one place that
-- knows how each register names its people. Callers check access first.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Stakeholder_Usage
(
    @StakeholderId INT
)
RETURNS TABLE
AS
RETURN
    SELECT src.EntityName, COUNT(*) AS UsageCount
    FROM app.Stakeholder AS s
    CROSS APPLY dbo.ufn_Assignment_Source(NULL, NULL, s.ProjectId) AS src
    WHERE s.StakeholderId = @StakeholderId
      AND src.StakeholderId = @StakeholderId
      AND src.[Status] <> N'Done'
    GROUP BY src.EntityName;
GO
