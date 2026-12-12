-- ufn_Financial_WbsBudget - every live WBS item of a project with its rolled-up budget, as the WBS
-- shows it (rolledBudget in src/modules/key-deliverables/schemas/wbs.ts): a leaf's own Budget, a
-- parent's the sum of the live leaves below it, NULL when none of them has one. Only what the actor
-- may read counts: nothing when 'key-deliverables' is denied (ufn_Permission_CanRead), and neither an
-- item nor a leaf the actor cannot see (ufn_Visibility_CanSee), so a total never carries a hidden
-- budget. The caller has checked the actor's membership of @ProjectId.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Financial_WbsBudget
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT,
    @ProjectId   INT
)
RETURNS TABLE
AS
RETURN
    WITH tree AS (
        SELECT k.KeyDeliverableId AS AncestorId, k.KeyDeliverableId
        FROM app.KeyDeliverable AS k
        WHERE k.ProjectId = @ProjectId AND k.IsDeleted = 0
        UNION ALL
        SELECT t.AncestorId, c.KeyDeliverableId
        FROM tree AS t
        JOIN app.KeyDeliverable AS c
          ON c.ParentKeyDeliverableId = t.KeyDeliverableId AND c.IsDeleted = 0
         AND c.ProjectId = @ProjectId
    )
    SELECT t.AncestorId AS KeyDeliverableId,
           CAST(SUM(leaf.Budget) AS DECIMAL(19, 2)) AS WbsBudget,
           CAST(MAX(CASE WHEN leaf.KeyDeliverableId = t.AncestorId THEN 1 ELSE 0 END) AS BIT) AS IsLeaf
    FROM tree AS t
    JOIN app.KeyDeliverable AS a ON a.KeyDeliverableId = t.AncestorId
    JOIN app.KeyDeliverable AS leaf ON leaf.KeyDeliverableId = t.KeyDeliverableId
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables') AS cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, a.VisibilityScope) AS av
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, leaf.VisibilityScope) AS lv
    WHERE cr.CanRead = 1 AND av.CanSee = 1 AND lv.CanSee = 1
      AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable AS c
                      WHERE c.ParentKeyDeliverableId = leaf.KeyDeliverableId AND c.IsDeleted = 0)
    GROUP BY t.AncestorId;
GO
