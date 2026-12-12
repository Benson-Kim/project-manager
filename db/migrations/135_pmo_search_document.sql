-- 135_pmo_search_document.sql — one search index row per live record of fifteen kinds (ADR-0091).
--   app.SearchDocument holds what global search matches and shows for a record: its title and a
--   plain-text snippet (never an HTML column), the project it belongs to, its creator (who alone
--   finds it when it has no project) and its visibility. internal.usp_SearchDocument_Sync keeps one
--   row in step inside every writer's transaction; a deleted or missing record has no row.
--   The live rows are indexed by seed 035_search_document.sql, which runs after the procedures so
--   the backfill and the writers read the one derivation, dbo.ufn_SearchDocument_Source.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.SearchDocument', N'U') IS NULL
BEGIN
    CREATE TABLE app.SearchDocument (
        SearchDocumentId BIGINT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_SearchDocument PRIMARY KEY,
        EntityName       NVARCHAR(50)   NOT NULL,
        EntityId         INT            NOT NULL,
        ProjectId        INT            NULL
            CONSTRAINT FK_SearchDocument_Project REFERENCES app.Project (ProjectId),
        OwnerUserId      INT            NULL,
        Title            NVARCHAR(300)  NOT NULL,
        Snippet          NVARCHAR(1000) NULL,
        VisibilityScope  NVARCHAR(20)   NULL,
        UpdatedAtUtc     DATETIME2      NOT NULL,
        CONSTRAINT UQ_SearchDocument_Entity UNIQUE (EntityName, EntityId),
        CONSTRAINT CK_SearchDocument_EntityName CHECK (EntityName IN (
            N'project', N'key-deliverable', N'requirement', N'risk-issue', N'decision', N'meeting',
            N'note', N'note-tab', N'board', N'board-card', N'todo-item', N'daily-activity',
            N'assumption-constraint', N'objective', N'checklist')),
        CONSTRAINT CK_SearchDocument_Title CHECK (LEN(Title) > 0),
        CONSTRAINT CK_SearchDocument_VisibilityScope CHECK (
            VisibilityScope IS NULL OR VisibilityScope IN (N'Internal', N'Shared'))
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = N'IX_SearchDocument_Project' AND object_id = OBJECT_ID(N'app.SearchDocument'))
    CREATE INDEX IX_SearchDocument_Project ON app.SearchDocument (ProjectId, EntityName)
        INCLUDE (EntityId, OwnerUserId, VisibilityScope);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = N'IX_SearchDocument_Owner' AND object_id = OBJECT_ID(N'app.SearchDocument'))
    CREATE INDEX IX_SearchDocument_Owner ON app.SearchDocument (OwnerUserId, EntityName)
        WHERE ProjectId IS NULL;
GO
