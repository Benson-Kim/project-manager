-- 109_whiteboard_projectless.sql — whiteboards without a project, as app.Note gained in 039.
--   app.Whiteboard.ProjectId becomes nullable: a project-less whiteboard lives in the shared space
--   every user may read and edit, where deleting needs Manager (Admin) — dbo.usp_Project_ResolveAccess
--   with @AllowProjectless = 1 (ADR-0021).
--   The FK and UX_Whiteboard_Name depend on the column, so they are dropped and recreated around the
--   change. The unique index keeps its filter: SQL Server treats NULLs as equal in a unique index, so
--   the shared space's board names stay unique among themselves without touching any project's.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.Whiteboard'), N'ProjectId', 'AllowsNull') = 0
BEGIN
    IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Whiteboard_Project')
        ALTER TABLE app.Whiteboard DROP CONSTRAINT FK_Whiteboard_Project;
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Whiteboard_Name'
                 AND object_id = OBJECT_ID(N'app.Whiteboard'))
        DROP INDEX UX_Whiteboard_Name ON app.Whiteboard;
    ALTER TABLE app.Whiteboard ALTER COLUMN ProjectId INT NULL;
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Whiteboard_Project')
    ALTER TABLE app.Whiteboard
        ADD CONSTRAINT FK_Whiteboard_Project FOREIGN KEY (ProjectId) REFERENCES app.Project (ProjectId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Whiteboard_Name'
                 AND object_id = OBJECT_ID(N'app.Whiteboard'))
    CREATE UNIQUE INDEX UX_Whiteboard_Name
        ON app.Whiteboard (ProjectId, Name) WHERE IsDeleted = 0;
GO
