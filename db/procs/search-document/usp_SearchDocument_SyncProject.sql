-- usp_SearchDocument_SyncProject — bring every search index row of one scope in line (ADR-0091), for
-- the writes that change many records at once: a delete that takes children with it (a board's
-- cards, a note's pages, a branch of the work breakdown, a requirement's sub-requirements), records
-- written from a meeting's action items, a restore from the recycle bin.
--   * @ProjectId: that project's rows (required unless @AllProjects = 1).
--   * @AllProjects = 1: every row, with or without a project (the seeded backfill).
-- A row whose record now sits in another scope is moved there, never dropped; only a record that is
-- gone loses its row. Only rows that differ from dbo.ufn_SearchDocument_Source are written.
-- Internal: after the caller's own access check; it refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_SearchDocument_SyncProject
    @ProjectId   INT,
    @AllProjects BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:The search index is kept inside the save of its record', 1;

    SET @AllProjects = ISNULL(@AllProjects, 0);
    IF @AllProjects = 0 AND @ProjectId IS NULL
        THROW 50004, N'VALIDATION:Project is required', 1;

    DECLARE @Wanted TABLE (
        EntityName      NVARCHAR(50)   NOT NULL,
        EntityId        INT            NOT NULL,
        ProjectId       INT            NULL,
        OwnerUserId     INT            NULL,
        Title           NVARCHAR(300)  NOT NULL,
        Snippet         NVARCHAR(1000) NULL,
        VisibilityScope NVARCHAR(20)   NULL,
        PRIMARY KEY (EntityName, EntityId)
    );

    INSERT INTO @Wanted (EntityName, EntityId, ProjectId, OwnerUserId, Title, Snippet, VisibilityScope)
    SELECT s.EntityName, s.EntityId, s.ProjectId, s.OwnerUserId, LEFT(s.Title, 300), s.Snippet, s.VisibilityScope
    FROM dbo.ufn_SearchDocument_Source(NULL, NULL, CASE WHEN @AllProjects = 1 THEN NULL ELSE @ProjectId END) AS s;

    -- A row of this scope whose record moved elsewhere keeps its record's answer.
    INSERT INTO @Wanted (EntityName, EntityId, ProjectId, OwnerUserId, Title, Snippet, VisibilityScope)
    SELECT s.EntityName, s.EntityId, s.ProjectId, s.OwnerUserId, LEFT(s.Title, 300), s.Snippet, s.VisibilityScope
    FROM app.SearchDocument AS d
    CROSS APPLY dbo.ufn_SearchDocument_Source(d.EntityName, d.EntityId, NULL) AS s
    WHERE @AllProjects = 0
      AND d.ProjectId = @ProjectId
      AND NOT EXISTS (SELECT 1 FROM @Wanted AS w WHERE w.EntityName = d.EntityName AND w.EntityId = d.EntityId);

    DELETE d
    FROM app.SearchDocument AS d
    WHERE (@AllProjects = 1 OR d.ProjectId = @ProjectId)
      AND NOT EXISTS (SELECT 1 FROM @Wanted AS w WHERE w.EntityName = d.EntityName AND w.EntityId = d.EntityId);

    UPDATE d
    SET ProjectId       = w.ProjectId,
        OwnerUserId     = w.OwnerUserId,
        Title           = w.Title,
        Snippet         = w.Snippet,
        VisibilityScope = w.VisibilityScope,
        UpdatedAtUtc    = SYSUTCDATETIME()
    FROM app.SearchDocument AS d
    JOIN @Wanted AS w ON w.EntityName = d.EntityName AND w.EntityId = d.EntityId
    WHERE EXISTS (SELECT d.ProjectId, d.OwnerUserId, d.Title, d.Snippet, d.VisibilityScope
                  EXCEPT
                  SELECT w.ProjectId, w.OwnerUserId, w.Title, w.Snippet, w.VisibilityScope);

    INSERT INTO app.SearchDocument
        (EntityName, EntityId, ProjectId, OwnerUserId, Title, Snippet, VisibilityScope, UpdatedAtUtc)
    SELECT w.EntityName, w.EntityId, w.ProjectId, w.OwnerUserId, w.Title, w.Snippet, w.VisibilityScope,
           SYSUTCDATETIME()
    FROM @Wanted AS w
    WHERE NOT EXISTS (SELECT 1 FROM app.SearchDocument AS d WITH (UPDLOCK, HOLDLOCK)
                      WHERE d.EntityName = w.EntityName AND d.EntityId = w.EntityId);
END;
GO
