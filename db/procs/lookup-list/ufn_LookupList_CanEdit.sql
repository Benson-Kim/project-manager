-- ufn_LookupList_CanEdit — who may edit the shared dropdown lists (ADR-0022): an Admin, or anyone
-- who is Manager on a live project. A stopgap until the role × permission matrix (docs/PLAN.md §12)
-- grants list editing per role and per module. Read by dbo.usp_LookupList_Set (the gate) and
-- dbo.usp_LookupList_GetCanEdit (what the page offers), so the two cannot disagree. Also the gate of
-- dbo.usp_ProjectFieldLabel_Save.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_LookupList_CanEdit
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT
)
RETURNS TABLE
AS
RETURN
    SELECT CanEdit = CAST(CASE
        WHEN @ActorRole = N'Admin' THEN 1
        WHEN EXISTS (SELECT 1
                     FROM app.ProjectAssignee a
                     JOIN app.Project p ON p.ProjectId = a.ProjectId AND p.IsDeleted = 0
                     WHERE a.UserId = @ActorUserId AND a.IsDeleted = 0
                       AND a.AccessLevel = N'Manager') THEN 1
        ELSE 0 END AS BIT);
GO
