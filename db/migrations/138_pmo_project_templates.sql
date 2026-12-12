-- 138_pmo_project_templates.sql — projects that serve as templates (ADR-0092).
--   app.Project gains IsTemplate: a project its Manager marked as a starting point for new
--   projects. usp_Project_Clone copies the parts of a project the caller picks (objectives, the work
--   breakdown, requirements, the financial structure, boards, checklists, added register columns,
--   risks) into a new project; any project the caller can read can be cloned, a template is only
--   the one the "New from template" list offers. The index serves that list.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.Project', N'IsTemplate') IS NULL
BEGIN
    ALTER TABLE app.Project
        ADD IsTemplate BIT NOT NULL
            CONSTRAINT DF_Project_IsTemplate DEFAULT 0;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_Project_Template' AND object_id = OBJECT_ID(N'app.Project')
)
    CREATE INDEX IX_Project_Template
        ON app.Project (ProjectName)
        INCLUDE (ProjectId)
        WHERE IsTemplate = 1 AND IsDeleted = 0;
GO
