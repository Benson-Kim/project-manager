-- usp_KeyDeliverableDependency_Link — link two work breakdown items in sequence (ADR-0046
-- decisions 5-10). The link is typed FS/SS/FF/SF with a lag in days; the type is a property of the
-- link, so a pair is never joined twice to carry two of them.
-- Access: Manager + key-deliverables:update on the project both items belong to. The project is
--   read from the predecessor's row, never from the caller, and the successor must be in that same
--   project — the composite foreign keys hold that too, but a VALIDATION says why.
-- Four rules cannot be constraints because each spans rows. All are taken after the app.Project
--   (UPDLOCK, HOLDLOCK) that ADR-0027 decision 4 requires, so a concurrent link cannot slip past
--   them: no duplicate live pair, no self-link, no pair where one item is the other's ancestor or
--   descendant (a summary already contains its branch), and no cycle.
-- A new link can be violated the moment it is made, so the scheduler runs before the commit and
--   the answer carries whatever it moved (decision 10).
-- The row is read before access is asserted, as every proc in this module does; collapsing that
--   existence oracle is ADR-0040's own branch, not this one's.
-- Audited (Action 'Create'). Returns the new DependencyId and the project id.
-- Entity app.KeyDeliverableDependency. Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverableDependency_Link
    @PredecessorId  INT,
    @SuccessorId    INT,
    @DependencyType CHAR(2),
    @LagDays        INT = 0,
    @ActorUserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @DependencyType NOT IN ('FS', 'SS', 'FF', 'SF')
        THROW 50004, N'VALIDATION:Unknown dependency type', 1;
    IF @LagDays IS NULL OR @LagDays NOT BETWEEN -3650 AND 3650
        THROW 50004, N'VALIDATION:Lag must be between -3650 and 3650 days', 1;
    IF @PredecessorId = @SuccessorId
        THROW 50004, N'VALIDATION:An item cannot depend on itself', 1;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @PredName NVARCHAR(255);
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope,
           @PredName = LEFT(NULLIF(TRIM([KeyRequirement]), N''), 255)
    FROM app.KeyDeliverable
    WHERE KeyDeliverableId = @PredecessorId AND IsDeleted = 0;
    IF @RowProjectId IS NULL
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:update', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK) WHERE ProjectId = @RowProjectId;

    IF EXISTS (
        SELECT 1
        FROM app.KeyDeliverable s
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, s.ProjectId, s.VisibilityScope) svis
        WHERE s.KeyDeliverableId = @SuccessorId AND s.IsDeleted = 0
          AND svis.CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    IF NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                   WHERE KeyDeliverableId = @PredecessorId AND IsDeleted = 0
                     AND ProjectId = @RowProjectId)
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    IF NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                   WHERE KeyDeliverableId = @SuccessorId AND IsDeleted = 0
                     AND ProjectId = @RowProjectId)
        THROW 50004, N'VALIDATION:Both items must be in the same project', 1;

    IF EXISTS (SELECT 1 FROM app.KeyDeliverableDependency
               WHERE PredecessorId = @PredecessorId AND SuccessorId = @SuccessorId
                 AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:These items are already linked', 1;

    IF EXISTS (SELECT 1 FROM dbo.ufn_KeyDeliverable_Branch(@PredecessorId)
               WHERE KeyDeliverableId = @SuccessorId)
       OR EXISTS (SELECT 1 FROM dbo.ufn_KeyDeliverable_Branch(@SuccessorId)
                  WHERE KeyDeliverableId = @PredecessorId)
        THROW 50004, N'VALIDATION:An item cannot depend on its own sub-item or summary', 1;

    -- Coupled WBS + dependency cycle check: shifting a successor shifts its descendants (Branch),
    -- and RollUp propagates date changes up to ancestors (Ancestors). Siblings are not pushed
    -- unless targeted by a dependency, so each reached node expands strictly UP and strictly DOWN
    -- (never up-then-down) before following outgoing dependency edges.
    DECLARE @Reached TABLE (KeyDeliverableId INT PRIMARY KEY);
    DECLARE @Frontier TABLE (KeyDeliverableId INT PRIMARY KEY);
    DECLARE @Lineage TABLE (KeyDeliverableId INT PRIMARY KEY);
    INSERT INTO @Reached (KeyDeliverableId) VALUES (@SuccessorId);
    INSERT INTO @Frontier (KeyDeliverableId) VALUES (@SuccessorId);

    DECLARE @Iter INT = 0;
    WHILE EXISTS (SELECT 1 FROM @Frontier) AND @Iter < 1000
    BEGIN
        DELETE FROM @Lineage;

        ;WITH up AS (
            SELECT kd.KeyDeliverableId, kd.ParentKeyDeliverableId, 0 AS Lvl
            FROM app.KeyDeliverable AS kd
            JOIN @Frontier AS f ON f.KeyDeliverableId = kd.KeyDeliverableId
            WHERE kd.ProjectId = @RowProjectId AND kd.IsDeleted = 0
            UNION ALL
            SELECT p.KeyDeliverableId, p.ParentKeyDeliverableId, up.Lvl + 1
            FROM up
            JOIN app.KeyDeliverable AS p ON p.KeyDeliverableId = up.ParentKeyDeliverableId
            WHERE p.ProjectId = @RowProjectId AND p.IsDeleted = 0 AND up.Lvl < 50
        ),
        down AS (
            SELECT kd.KeyDeliverableId, 0 AS Lvl
            FROM app.KeyDeliverable AS kd
            JOIN @Frontier AS f ON f.KeyDeliverableId = kd.KeyDeliverableId
            WHERE kd.ProjectId = @RowProjectId AND kd.IsDeleted = 0
            UNION ALL
            SELECT c.KeyDeliverableId, down.Lvl + 1
            FROM down
            JOIN app.KeyDeliverable AS c ON c.ParentKeyDeliverableId = down.KeyDeliverableId
            WHERE c.ProjectId = @RowProjectId AND c.IsDeleted = 0 AND down.Lvl < 50
        )
        INSERT INTO @Lineage (KeyDeliverableId)
        SELECT KeyDeliverableId FROM up
        UNION
        SELECT KeyDeliverableId FROM down;

        IF EXISTS (SELECT 1 FROM @Lineage WHERE KeyDeliverableId = @PredecessorId)
            THROW 50004, N'VALIDATION:That would make a loop of dependencies', 1;

        DELETE FROM @Frontier;

        INSERT INTO @Frontier (KeyDeliverableId)
        SELECT DISTINCT d.SuccessorId
        FROM app.KeyDeliverableDependency AS d
        JOIN @Lineage AS l ON l.KeyDeliverableId = d.PredecessorId
        WHERE d.ProjectId = @RowProjectId
          AND d.IsDeleted = 0
          AND NOT EXISTS (SELECT 1 FROM @Reached AS r WHERE r.KeyDeliverableId = d.SuccessorId);

        INSERT INTO @Reached (KeyDeliverableId)
        SELECT KeyDeliverableId FROM @Frontier;

        SET @Iter = @Iter + 1;
    END;

    IF @Iter >= 1000 AND EXISTS (SELECT 1 FROM @Frontier)
        THROW 50004, N'VALIDATION:Dependency chain is too deep to verify', 1;

    INSERT INTO app.KeyDeliverableDependency
        (ProjectId, PredecessorId, SuccessorId, DependencyType, LagDays, CreatedBy)
    VALUES (@RowProjectId, @PredecessorId, @SuccessorId, @DependencyType, @LagDays, @ActorUserId);

    DECLARE @DependencyId INT = CAST(SCOPE_IDENTITY() AS INT);

    DECLARE @SuccName NVARCHAR(255) =
        (SELECT LEFT(NULLIF(TRIM([KeyRequirement]), N''), 255) FROM app.KeyDeliverable WHERE KeyDeliverableId = @SuccessorId);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.KeyDeliverableDependency',
            CAST(@DependencyId AS NVARCHAR(64)),
            @RowProjectId,
            LEFT(CONCAT(@PredName, N' -> ', @SuccName), 255),
            (SELECT @PredecessorId AS predecessorId, @SuccessorId AS successorId,
                    @DependencyType AS dependencyType, @LagDays AS lagDays
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_KeyDeliverable_CascadeDependencies
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId;

    COMMIT;

    SELECT @DependencyId AS DependencyId, @RowProjectId AS ProjectId;
END;
GO
