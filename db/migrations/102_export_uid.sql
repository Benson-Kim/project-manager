-- 102_export_uid.sql — ExportUid: the key a row keeps across an export and an import.
-- A row id is an INT IDENTITY of one database, so it can never leave in a file. ExportUid is written
-- once, when the row is created, and never changed: a file refers to rows by it, and an import
-- recognises the rows it already has by it. It is unique inside one project and counts soft-deleted
-- rows, so a row deleted here is still recognised when a file brings it back.
-- First two exportable tables: app.Requirement and app.KeyDeliverable. Every later exportable table
-- takes the same column and index. Additive and idempotent; existing rows each get their own value.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.Requirement', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.Requirement
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_Requirement_ExportUid DEFAULT NEWID();
END
GO

IF COL_LENGTH(N'app.KeyDeliverable', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.KeyDeliverable
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_KeyDeliverable_ExportUid DEFAULT NEWID();
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Requirement_ProjectId_ExportUid'
               AND object_id = OBJECT_ID(N'app.Requirement'))
    CREATE UNIQUE INDEX UX_Requirement_ProjectId_ExportUid
        ON app.Requirement (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_KeyDeliverable_ProjectId_ExportUid'
               AND object_id = OBJECT_ID(N'app.KeyDeliverable'))
    CREATE UNIQUE INDEX UX_KeyDeliverable_ProjectId_ExportUid
        ON app.KeyDeliverable (ProjectId, ExportUid);
GO
