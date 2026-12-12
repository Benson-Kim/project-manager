-- ufn_Visibility_CanSee — inline visibility check for Internal vs Shared items.
-- Returns CanSee = 1 when the actor is Admin, when the item is project-less or Shared, or when
-- the actor has no active external project assignment (IsExternal = 1) on @ProjectId.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Visibility_CanSee
(
    @ActorRole       NVARCHAR(50),
    @ActorUserId     INT,
    @ProjectId       INT,
    @VisibilityScope VARCHAR(10)
)
RETURNS TABLE
AS
RETURN
    SELECT CanSee = CAST(
        CASE WHEN @ActorRole = N'Admin' THEN 1
             WHEN @ProjectId IS NULL THEN 1
             WHEN ISNULL(@VisibilityScope, 'Shared') <> 'Internal' THEN 1
             WHEN NOT EXISTS (
                 SELECT 1 FROM app.ProjectAssignee pa
                 WHERE pa.ProjectId = @ProjectId
                   AND pa.UserId = @ActorUserId
                   AND pa.IsDeleted = 0
                   AND pa.IsExternal = 1
             ) THEN 1
             ELSE 0
        END AS BIT);
GO
