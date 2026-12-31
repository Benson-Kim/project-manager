-- ufn_KeyDeliverable_DatesFor — the start and end of one item as the actor may see them: one row.
-- @StartDate and @Deadline are the item's stored dates, which are the answer in most cases. A
--   parent's are rolled up from all its sub-items, so when some in its branch are Internal and the
--   actor may not see those (ufn_Visibility_CanSee), or @SharedOnly = 1, its dates are worked out
--   again from the items at the bottom of the branch it can see, NULL when it can see none with a
--   date. What sits under a hidden item is not under this one for that actor, as on their own
--   project page.
-- The branch is read only for an actor who cannot see Internal items.
-- Lives with the access rules so that both appliers create it before board-card/, which reads it.
-- Membership and the 'key-deliverables' read are the caller's check. Procs only; the application
--   never calls it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_KeyDeliverable_DatesFor
(
    @ActorRole        NVARCHAR(50),
    @ActorUserId      INT,
    @ProjectId        INT,
    @KeyDeliverableId INT,
    @StartDate        DATETIME2,
    @Deadline         DATETIME2,
    @SharedOnly       BIT
)
RETURNS TABLE
AS
RETURN
    WITH branch AS (
        SELECT c.KeyDeliverableId, c.StartDate, c.Deadline, c.VisibilityScope, 1 AS Depth
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, 'Internal') AS v
        JOIN app.KeyDeliverable AS c
            ON c.ParentKeyDeliverableId = @KeyDeliverableId AND c.IsDeleted = 0
        WHERE v.CanSee = 0 OR @SharedOnly = 1
        UNION ALL
        SELECT c.KeyDeliverableId, c.StartDate, c.Deadline, c.VisibilityScope, b.Depth + 1
        FROM branch AS b
        JOIN app.KeyDeliverable AS c
            ON c.ParentKeyDeliverableId = b.KeyDeliverableId AND c.IsDeleted = 0
        WHERE b.VisibilityScope <> 'Internal' AND b.Depth < 50
    ),
    seen AS (
        SELECT SUM(CASE WHEN b.VisibilityScope = 'Internal' THEN 1 ELSE 0 END) AS Hidden,
               MIN(CASE WHEN b.VisibilityScope <> 'Internal' AND k.KeyDeliverableId IS NULL
                        THEN b.StartDate END) AS StartDate,
               MAX(CASE WHEN b.VisibilityScope <> 'Internal' AND k.KeyDeliverableId IS NULL
                        THEN b.Deadline END) AS Deadline
        FROM branch AS b
        OUTER APPLY (SELECT TOP (1) ch.KeyDeliverableId
                     FROM app.KeyDeliverable AS ch
                     WHERE ch.ParentKeyDeliverableId = b.KeyDeliverableId AND ch.IsDeleted = 0) AS k
    )
    SELECT CASE WHEN s.Hidden > 0 THEN s.StartDate ELSE @StartDate END AS StartDate,
           CASE WHEN s.Hidden > 0 THEN s.Deadline ELSE @Deadline END AS Deadline
    FROM seen AS s;
GO
