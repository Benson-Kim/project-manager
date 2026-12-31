-- ufn_TodoItem_AccessLevel — the to-do access rule (ADR-0021) as an inline table-valued function,
-- so dbo.usp_TodoItem_AssertAccess (one to-do), the to-do/alert list procs (every row) and search
-- share it:
--   * The project rule applies first (dbo.ufn_AccessLevel_Resolve; project-less to-dos allowed).
--   * A to-do belongs to its creator. Outside a project the owner holds Manager on it; inside one,
--     the owner is bounded by their project level (NULL when no longer assigned).
--   * That project's managers, or an Admin, hold Manager.
--   * The assignee (the live person linked to the actor's account, never a name or email) holds
--     their project level, or Contributor on a to-do with no project.
--   * Anyone else: NULL.
-- IsParty: the actor created the to-do or is its assignee. IsAssigneeOnly: the actor has it only as
-- its assignee, so they may not move it to another project or see other people's alerts on it.
-- @ActorRole must come from dbo.usp_User_GetActorRole. Procs only; the application never calls it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_TodoItem_AccessLevel
(
    @ActorRole        NVARCHAR(50),
    @ActorUserId      INT,
    @ProjectId        INT,
    @OwnerUserId      INT,
    @AssigneePersonId INT
)
RETURNS TABLE
AS
RETURN
    SELECT AccessLevel = CAST(
               CASE WHEN @OwnerUserId = @ActorUserId
                        THEN CASE WHEN @ProjectId IS NULL THEN N'Manager' ELSE r.AccessLevel END
                    WHEN r.AccessLevel = N'Manager' THEN N'Manager'
                    WHEN me.IsAssignee = 1
                        THEN CASE WHEN @ProjectId IS NULL THEN N'Contributor' ELSE r.AccessLevel END
               END AS NVARCHAR(20)),
           IsParty = CAST(CASE WHEN @OwnerUserId = @ActorUserId OR me.IsAssignee = 1 THEN 1 ELSE 0 END AS BIT),
           IsAssigneeOnly = CAST(CASE WHEN me.IsAssignee = 1 AND @OwnerUserId <> @ActorUserId
                                           AND ISNULL(r.AccessLevel, N'') <> N'Manager' THEN 1 ELSE 0 END AS BIT)
    FROM dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, @ProjectId, 1) r
    CROSS APPLY (SELECT CASE WHEN EXISTS
                            (SELECT 1 FROM app.Person AS p
                             WHERE p.PersonId = @AssigneePersonId AND p.UserId = @ActorUserId AND p.IsDeleted = 0)
                        THEN 1 ELSE 0 END AS IsAssignee) AS me;
GO
