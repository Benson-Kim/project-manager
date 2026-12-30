-- ufn_Project_CreateRoom — whether this person may create one more project: one row. A non-Admin may
-- hold at most 200 live projects they created; an Admin is not limited. Read by
-- internal.usp_Project_AssertCreateRoom, which enforces it under a lock, and by
-- dbo.usp_Project_GetCreateRoom, which lets the page say so before a form is filled in.
-- 200 is ACTIVE_PROJECT_LIMIT in src/modules/projects/schemas/project.ts.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Project_CreateRoom
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT
)
RETURNS TABLE
AS
RETURN
    SELECT HasRoom = CAST(CASE
               WHEN @ActorRole = N'Admin' THEN 1
               WHEN (SELECT COUNT(*) FROM app.Project
                     WHERE CreatedBy = @ActorUserId AND IsDeleted = 0) >= 200 THEN 0
               ELSE 1 END AS BIT);
GO
