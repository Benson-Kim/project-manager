-- ufn_SearchDocument_CanSee — whether the actor may find one search index row (ADR-0091). The one
-- rule both usp_Search_Global and usp_Search_Browse apply to the fifteen indexed kinds:
--   * a row with no project is found by its creator only, a to-do also by its assignee;
--   * otherwise the project must be live and grant the actor a level (dbo.ufn_AccessLevel_Resolve),
--     no per-person denial may hide the kind's section (dbo.ufn_Permission_CanRead), and an
--     external member never finds an Internal record (dbo.ufn_Visibility_CanSee);
--   * a to-do also follows the to-do rule (dbo.ufn_TodoItem_AccessLevel): its creator, its
--     assignee or a Manager of its project.
-- @ActorRole must come from dbo.usp_User_GetActorRole, never from the caller's caller.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_SearchDocument_CanSee
(
    @ActorRole       NVARCHAR(50),
    @ActorUserId     INT,
    @EntityName      NVARCHAR(50),
    @EntityId        INT,
    @ProjectId       INT,
    @OwnerUserId     INT,
    @VisibilityScope NVARCHAR(20)
)
RETURNS TABLE
AS
RETURN
    SELECT CanSee = CAST(
        CASE WHEN @ProjectId IS NULL
                 THEN CASE WHEN @OwnerUserId = @ActorUserId OR todo.IsParty = 1 THEN 1 ELSE 0 END
             WHEN acc.AccessLevel IS NULL THEN 0
             WHEN cr.CanRead = 0 THEN 0
             WHEN vis.CanSee = 0 THEN 0
             WHEN @EntityName = N'todo-item' AND todo.AccessLevel IS NULL THEN 0
             ELSE 1
        END AS BIT)
    FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, @ProjectId, 0) AS acc
    OUTER APPLY (SELECT own.AccessLevel, own.IsParty
                 FROM app.TodoItem AS ti
                 CROSS APPLY dbo.ufn_TodoItem_AccessLevel(
                     @ActorRole, @ActorUserId, ti.ProjectId, ti.CreatedBy, ti.AssigneePersonId) AS own
                 WHERE @EntityName = N'todo-item' AND ti.TodoItemId = @EntityId) AS todo
    CROSS JOIN dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId,
        CASE @EntityName
            WHEN N'project' THEN N'projects'
            WHEN N'key-deliverable' THEN N'key-deliverables'
            WHEN N'requirement' THEN N'requirements'
            WHEN N'risk-issue' THEN N'risks-issues'
            WHEN N'decision' THEN N'decisions'
            WHEN N'meeting' THEN N'meetings'
            WHEN N'note' THEN N'notes'
            WHEN N'note-tab' THEN N'notes'
            WHEN N'board' THEN N'boards'
            WHEN N'board-card' THEN N'boards'
            WHEN N'todo-item' THEN N'todo-items'
            WHEN N'daily-activity' THEN N'daily-activities'
            WHEN N'assumption-constraint' THEN N'assumptions-constraints'
            WHEN N'objective' THEN N'objectives'
            WHEN N'checklist' THEN N'checklists'
        END) AS cr
    CROSS JOIN dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId,
        CAST(@VisibilityScope AS VARCHAR(10))) AS vis;
GO
