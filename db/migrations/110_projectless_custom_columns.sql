-- 110_projectless_custom_columns.sql — the daily activity and to-do lists' own column names and
-- added columns for the records that belong to no project (ADR-0021's shared space), which 091 gave
-- only to projects.
--
--   ProjectId becomes nullable on app.<Entity>Label, <Entity>Column, <Entity>ColumnOption and
--   <Entity>Cell: NULL is the shared space, one space of its own beside the projects. The unique
--   keys on (ProjectId, ColumnKey) and (ProjectId, Name) need no change — SQL Server reads two NULLs
--   as equal in a unique key, so the shared space's names stay unique among themselves.
--
--   The cell and option keys could not simply follow: a composite foreign key is not checked at all
--   when any of its columns is NULL, so a cell in the shared space would have pointed anywhere. They
--   move instead to ProjectKey, a persisted ISNULL(ProjectId, 0), where the shared space is the key
--   0 and the check holds for every row — a cell still cannot name a column from another space.
--
-- Additive and idempotent: an older build ignores ProjectKey, and re-running changes nothing.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- Daily activities
-- ---------------------------------------------------------------------------

IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityCell_DailyActivity')
    ALTER TABLE app.DailyActivityCell DROP CONSTRAINT FK_DailyActivityCell_DailyActivity;
GO
IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityCell_Column')
    ALTER TABLE app.DailyActivityCell DROP CONSTRAINT FK_DailyActivityCell_Column;
GO
IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityColumnOption_Column')
    ALTER TABLE app.DailyActivityColumnOption DROP CONSTRAINT FK_DailyActivityColumnOption_Column;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.DailyActivityLabel'), N'ProjectId', 'AllowsNull') = 0
BEGIN
    IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityLabel_Project')
        ALTER TABLE app.DailyActivityLabel DROP CONSTRAINT FK_DailyActivityLabel_Project;
    IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_DailyActivityLabel')
        ALTER TABLE app.DailyActivityLabel DROP CONSTRAINT UQ_DailyActivityLabel;
    ALTER TABLE app.DailyActivityLabel ALTER COLUMN ProjectId INT NULL;
END;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.DailyActivityColumn'), N'ProjectId', 'AllowsNull') = 0
BEGIN
    IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityColumn_Project')
        ALTER TABLE app.DailyActivityColumn DROP CONSTRAINT FK_DailyActivityColumn_Project;
    IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_DailyActivityColumn_Project')
        ALTER TABLE app.DailyActivityColumn DROP CONSTRAINT UQ_DailyActivityColumn_Project;
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_DailyActivityColumn_Name'
                 AND object_id = OBJECT_ID(N'app.DailyActivityColumn'))
        DROP INDEX UX_DailyActivityColumn_Name ON app.DailyActivityColumn;
    ALTER TABLE app.DailyActivityColumn ALTER COLUMN ProjectId INT NULL;
END;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.DailyActivityColumnOption'), N'ProjectId', 'AllowsNull') = 0
    ALTER TABLE app.DailyActivityColumnOption ALTER COLUMN ProjectId INT NULL;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.DailyActivityCell'), N'ProjectId', 'AllowsNull') = 0
    ALTER TABLE app.DailyActivityCell ALTER COLUMN ProjectId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityLabel_Project')
    ALTER TABLE app.DailyActivityLabel
        ADD CONSTRAINT FK_DailyActivityLabel_Project FOREIGN KEY (ProjectId)
            REFERENCES app.Project (ProjectId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_DailyActivityLabel')
    ALTER TABLE app.DailyActivityLabel
        ADD CONSTRAINT UQ_DailyActivityLabel UNIQUE (ProjectId, ColumnKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityColumn_Project')
    ALTER TABLE app.DailyActivityColumn
        ADD CONSTRAINT FK_DailyActivityColumn_Project FOREIGN KEY (ProjectId)
            REFERENCES app.Project (ProjectId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_DailyActivityColumn_Name'
                 AND object_id = OBJECT_ID(N'app.DailyActivityColumn'))
    CREATE UNIQUE INDEX UX_DailyActivityColumn_Name
        ON app.DailyActivityColumn (ProjectId, Name) WHERE IsDeleted = 0;
GO

IF COL_LENGTH(N'app.DailyActivity', N'ProjectKey') IS NULL
    ALTER TABLE app.DailyActivity ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO
IF COL_LENGTH(N'app.DailyActivityColumn', N'ProjectKey') IS NULL
    ALTER TABLE app.DailyActivityColumn ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO
IF COL_LENGTH(N'app.DailyActivityColumnOption', N'ProjectKey') IS NULL
    ALTER TABLE app.DailyActivityColumnOption ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO
IF COL_LENGTH(N'app.DailyActivityCell', N'ProjectKey') IS NULL
    ALTER TABLE app.DailyActivityCell ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_DailyActivity_ProjectKey')
    ALTER TABLE app.DailyActivity
        ADD CONSTRAINT UQ_DailyActivity_ProjectKey UNIQUE (DailyActivityId, ProjectKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_DailyActivityColumn_ProjectKey')
    ALTER TABLE app.DailyActivityColumn
        ADD CONSTRAINT UQ_DailyActivityColumn_ProjectKey UNIQUE (DailyActivityColumnId, ProjectKey);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityColumnOption_Column')
    ALTER TABLE app.DailyActivityColumnOption
        ADD CONSTRAINT FK_DailyActivityColumnOption_Column
            FOREIGN KEY (DailyActivityColumnId, ProjectKey)
            REFERENCES app.DailyActivityColumn (DailyActivityColumnId, ProjectKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityCell_DailyActivity')
    ALTER TABLE app.DailyActivityCell
        ADD CONSTRAINT FK_DailyActivityCell_DailyActivity
            FOREIGN KEY (DailyActivityId, ProjectKey)
            REFERENCES app.DailyActivity (DailyActivityId, ProjectKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DailyActivityCell_Column')
    ALTER TABLE app.DailyActivityCell
        ADD CONSTRAINT FK_DailyActivityCell_Column
            FOREIGN KEY (DailyActivityColumnId, ProjectKey)
            REFERENCES app.DailyActivityColumn (DailyActivityColumnId, ProjectKey);
GO

-- ---------------------------------------------------------------------------
-- To-do items
-- ---------------------------------------------------------------------------

IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemCell_TodoItem')
    ALTER TABLE app.TodoItemCell DROP CONSTRAINT FK_TodoItemCell_TodoItem;
GO
IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemCell_Column')
    ALTER TABLE app.TodoItemCell DROP CONSTRAINT FK_TodoItemCell_Column;
GO
IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemColumnOption_Column')
    ALTER TABLE app.TodoItemColumnOption DROP CONSTRAINT FK_TodoItemColumnOption_Column;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.TodoItemLabel'), N'ProjectId', 'AllowsNull') = 0
BEGIN
    IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemLabel_Project')
        ALTER TABLE app.TodoItemLabel DROP CONSTRAINT FK_TodoItemLabel_Project;
    IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_TodoItemLabel')
        ALTER TABLE app.TodoItemLabel DROP CONSTRAINT UQ_TodoItemLabel;
    ALTER TABLE app.TodoItemLabel ALTER COLUMN ProjectId INT NULL;
END;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.TodoItemColumn'), N'ProjectId', 'AllowsNull') = 0
BEGIN
    IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemColumn_Project')
        ALTER TABLE app.TodoItemColumn DROP CONSTRAINT FK_TodoItemColumn_Project;
    IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_TodoItemColumn_Project')
        ALTER TABLE app.TodoItemColumn DROP CONSTRAINT UQ_TodoItemColumn_Project;
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_TodoItemColumn_Name'
                 AND object_id = OBJECT_ID(N'app.TodoItemColumn'))
        DROP INDEX UX_TodoItemColumn_Name ON app.TodoItemColumn;
    ALTER TABLE app.TodoItemColumn ALTER COLUMN ProjectId INT NULL;
END;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.TodoItemColumnOption'), N'ProjectId', 'AllowsNull') = 0
    ALTER TABLE app.TodoItemColumnOption ALTER COLUMN ProjectId INT NULL;
GO

IF COLUMNPROPERTY(OBJECT_ID(N'app.TodoItemCell'), N'ProjectId', 'AllowsNull') = 0
    ALTER TABLE app.TodoItemCell ALTER COLUMN ProjectId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemLabel_Project')
    ALTER TABLE app.TodoItemLabel
        ADD CONSTRAINT FK_TodoItemLabel_Project FOREIGN KEY (ProjectId)
            REFERENCES app.Project (ProjectId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_TodoItemLabel')
    ALTER TABLE app.TodoItemLabel
        ADD CONSTRAINT UQ_TodoItemLabel UNIQUE (ProjectId, ColumnKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemColumn_Project')
    ALTER TABLE app.TodoItemColumn
        ADD CONSTRAINT FK_TodoItemColumn_Project FOREIGN KEY (ProjectId)
            REFERENCES app.Project (ProjectId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_TodoItemColumn_Name'
                 AND object_id = OBJECT_ID(N'app.TodoItemColumn'))
    CREATE UNIQUE INDEX UX_TodoItemColumn_Name
        ON app.TodoItemColumn (ProjectId, Name) WHERE IsDeleted = 0;
GO

IF COL_LENGTH(N'app.TodoItem', N'ProjectKey') IS NULL
    ALTER TABLE app.TodoItem ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO
IF COL_LENGTH(N'app.TodoItemColumn', N'ProjectKey') IS NULL
    ALTER TABLE app.TodoItemColumn ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO
IF COL_LENGTH(N'app.TodoItemColumnOption', N'ProjectKey') IS NULL
    ALTER TABLE app.TodoItemColumnOption ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO
IF COL_LENGTH(N'app.TodoItemCell', N'ProjectKey') IS NULL
    ALTER TABLE app.TodoItemCell ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_TodoItem_ProjectKey')
    ALTER TABLE app.TodoItem
        ADD CONSTRAINT UQ_TodoItem_ProjectKey UNIQUE (TodoItemId, ProjectKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_TodoItemColumn_ProjectKey')
    ALTER TABLE app.TodoItemColumn
        ADD CONSTRAINT UQ_TodoItemColumn_ProjectKey UNIQUE (TodoItemColumnId, ProjectKey);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemColumnOption_Column')
    ALTER TABLE app.TodoItemColumnOption
        ADD CONSTRAINT FK_TodoItemColumnOption_Column
            FOREIGN KEY (TodoItemColumnId, ProjectKey)
            REFERENCES app.TodoItemColumn (TodoItemColumnId, ProjectKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemCell_TodoItem')
    ALTER TABLE app.TodoItemCell
        ADD CONSTRAINT FK_TodoItemCell_TodoItem
            FOREIGN KEY (TodoItemId, ProjectKey)
            REFERENCES app.TodoItem (TodoItemId, ProjectKey);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TodoItemCell_Column')
    ALTER TABLE app.TodoItemCell
        ADD CONSTRAINT FK_TodoItemCell_Column
            FOREIGN KEY (TodoItemColumnId, ProjectKey)
            REFERENCES app.TodoItemColumn (TodoItemColumnId, ProjectKey);
GO
