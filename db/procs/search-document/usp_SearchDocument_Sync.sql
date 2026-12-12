-- usp_SearchDocument_Sync — bring one record's search index row in line with the record (ADR-0091):
-- reads what dbo.ufn_SearchDocument_Source says the record shows and writes it to
-- app.SearchDocument; a deleted or missing record (or one whose project is deleted) loses its row.
-- A note's pages follow the note (its project, visibility and title) and a board's cards follow the
-- board (its project), so syncing a note or a board also syncs every page or card under it.
-- Every create, update, delete and restore writer of the fifteen indexed kinds calls this once per
-- record it changes, inside its own transaction, so the record and its index commit together.
-- Internal: after the writer's own access check; it refuses to run outside a transaction.
-- A NULL @EntityId (nothing was written) does nothing. THROW 50004 VALIDATION for an unknown kind.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_SearchDocument_Sync
    @EntityName NVARCHAR(50),
    @EntityId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:The search index is kept inside the save of its record', 1;
    IF @EntityId IS NULL
        RETURN;
    IF @EntityName IS NULL
       OR @EntityName NOT IN (N'project', N'key-deliverable', N'requirement', N'risk-issue', N'decision',
                              N'meeting', N'note', N'note-tab', N'board', N'board-card', N'todo-item',
                              N'daily-activity', N'assumption-constraint', N'objective', N'checklist')
        THROW 50004, N'VALIDATION:Unknown search document', 1;

    DECLARE @Keys TABLE (
        EntityName NVARCHAR(50) NOT NULL,
        EntityId   INT          NOT NULL,
        PRIMARY KEY (EntityName, EntityId)
    );
    INSERT INTO @Keys (EntityName, EntityId) VALUES (@EntityName, @EntityId);

    IF @EntityName = N'note'
        INSERT INTO @Keys (EntityName, EntityId)
        SELECT N'note-tab', nt.NoteTabId
        FROM app.NoteTab AS nt
        WHERE nt.NoteId = @EntityId
          AND (nt.IsDeleted = 0
               OR EXISTS (SELECT 1 FROM app.SearchDocument AS d
                          WHERE d.EntityName = N'note-tab' AND d.EntityId = nt.NoteTabId));

    IF @EntityName = N'board'
        INSERT INTO @Keys (EntityName, EntityId)
        SELECT N'board-card', c.BoardCardId
        FROM app.BoardCard AS c
        WHERE c.BoardId = @EntityId
          AND (c.IsDeleted = 0
               OR EXISTS (SELECT 1 FROM app.SearchDocument AS d
                          WHERE d.EntityName = N'board-card' AND d.EntityId = c.BoardCardId));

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
    FROM @Keys AS k
    CROSS APPLY dbo.ufn_SearchDocument_Source(k.EntityName, k.EntityId, NULL) AS s;

    DELETE d
    FROM app.SearchDocument AS d
    JOIN @Keys AS k ON k.EntityName = d.EntityName AND k.EntityId = d.EntityId
    WHERE NOT EXISTS (SELECT 1 FROM @Wanted AS w WHERE w.EntityName = d.EntityName AND w.EntityId = d.EntityId);

    UPDATE d
    SET ProjectId       = w.ProjectId,
        OwnerUserId     = w.OwnerUserId,
        Title           = w.Title,
        Snippet         = w.Snippet,
        VisibilityScope = w.VisibilityScope,
        UpdatedAtUtc    = SYSUTCDATETIME()
    FROM app.SearchDocument AS d WITH (UPDLOCK, HOLDLOCK)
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
