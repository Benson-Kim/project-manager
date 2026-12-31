-- ufn_KeyDeliverable_Progress — percent done of every live item of a project, 0 to 100, unrounded,
-- whoever is asking: dbo.ufn_KeyDeliverable_ProgressFor, which holds the rules, read as an Admin.
-- IsSummary marks the items with sub-items. Callers: internal.usp_KeyDeliverable_RollUp and
-- usp_ProjectBaseline_Capture; earned value reads the leaves. Procs only; the application never
-- calls it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_KeyDeliverable_Progress
(
    @ProjectId INT
)
RETURNS @Result TABLE (
    KeyDeliverableId INT   NOT NULL PRIMARY KEY,
    Progress         FLOAT NOT NULL,
    IsSummary        BIT   NOT NULL
)
AS
BEGIN
    INSERT INTO @Result (KeyDeliverableId, Progress, IsSummary)
    SELECT KeyDeliverableId, Progress, IsSummary
    FROM dbo.ufn_KeyDeliverable_ProgressFor(@ProjectId, N'Admin', NULL, 0);

    RETURN;
END;
GO
