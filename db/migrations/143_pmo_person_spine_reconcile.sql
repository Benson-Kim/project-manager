-- 143_pmo_person_spine_reconcile.sql — bring app.Person and app.Assignment to the 133 shape when
-- 133 found both tables already made by an earlier person migration and so skipped them.
--   1. app.Person gains IsExternal, RoleTitle, Department, DefaultWeeklyHours and DefaultHourlyRate.
--   2. app.Assignment gains WorkTitle and AllocationPct, lets ProjectId be NULL, and gives any
--      extra NOT NULL column without a default one, so the 130-shaped writer can insert.
--   3. Statuses outside Open, OnHold and Done become Open; Done rows stay Done.
-- On a database where 130 made the tables, every step finds its work done and changes nothing.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.Person', N'IsExternal') IS NULL
    ALTER TABLE app.Person ADD IsExternal BIT NOT NULL CONSTRAINT DF_Person_IsExternal DEFAULT 0;
IF COL_LENGTH(N'app.Person', N'RoleTitle') IS NULL
    ALTER TABLE app.Person ADD RoleTitle NVARCHAR(100) NULL;
IF COL_LENGTH(N'app.Person', N'Department') IS NULL
    ALTER TABLE app.Person ADD Department NVARCHAR(100) NULL;
IF COL_LENGTH(N'app.Person', N'DefaultWeeklyHours') IS NULL
    ALTER TABLE app.Person ADD DefaultWeeklyHours DECIMAL(5, 2) NOT NULL
        CONSTRAINT DF_Person_DefaultWeeklyHours DEFAULT 40.00;
IF COL_LENGTH(N'app.Person', N'DefaultHourlyRate') IS NULL
    ALTER TABLE app.Person ADD DefaultHourlyRate DECIMAL(12, 2) NULL;
GO

IF OBJECT_ID(N'app.CK_Person_DefaultWeeklyHours', N'C') IS NULL
    ALTER TABLE app.Person ADD CONSTRAINT CK_Person_DefaultWeeklyHours
        CHECK (DefaultWeeklyHours BETWEEN 0 AND 168);
IF OBJECT_ID(N'app.CK_Person_DefaultHourlyRate', N'C') IS NULL
    ALTER TABLE app.Person ADD CONSTRAINT CK_Person_DefaultHourlyRate
        CHECK (DefaultHourlyRate IS NULL OR DefaultHourlyRate >= 0);
GO

IF COL_LENGTH(N'app.Assignment', N'WorkTitle') IS NULL
    ALTER TABLE app.Assignment ADD WorkTitle NVARCHAR(300) NOT NULL
        CONSTRAINT DF_Assignment_WorkTitle DEFAULT N'Untitled' WITH VALUES;
IF COL_LENGTH(N'app.Assignment', N'AllocationPct') IS NULL
    ALTER TABLE app.Assignment ADD AllocationPct DECIMAL(5, 2) NULL;
GO

IF OBJECT_ID(N'app.CK_Assignment_AllocationPct', N'C') IS NULL
    ALTER TABLE app.Assignment ADD CONSTRAINT CK_Assignment_AllocationPct
        CHECK (AllocationPct IS NULL OR AllocationPct BETWEEN 0 AND 100);
GO

-- A NOT NULL column the 130 writer does not name needs a default, or every insert fails.
DECLARE @Column SYSNAME, @Type SYSNAME, @Sql NVARCHAR(MAX);
DECLARE extra CURSOR LOCAL FAST_FORWARD FOR
    SELECT c.name, t.name
    FROM sys.columns AS c
    JOIN sys.types AS t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'app.Assignment')
      AND c.is_nullable = 0 AND c.default_object_id = 0
      AND c.is_identity = 0 AND c.is_computed = 0 AND t.name <> N'timestamp'
      AND c.name NOT IN (N'AssignmentId', N'PersonId', N'ProjectId', N'EntityName', N'EntityId',
                         N'WorkTitle', N'Status', N'IsDeleted', N'CreatedAtUtc', N'CreatedBy');
OPEN extra;
FETCH NEXT FROM extra INTO @Column, @Type;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @Sql = CASE
        WHEN @Type IN (N'date', N'datetime', N'datetime2', N'smalldatetime')
            THEN N'ALTER TABLE app.Assignment ADD CONSTRAINT ' + QUOTENAME(N'DF_Assignment_' + @Column)
                 + N' DEFAULT ''9999-12-31'' FOR ' + QUOTENAME(@Column) + N';'
        WHEN @Type IN (N'int', N'bigint', N'smallint', N'tinyint', N'bit', N'decimal', N'numeric')
            THEN N'ALTER TABLE app.Assignment ADD CONSTRAINT ' + QUOTENAME(N'DF_Assignment_' + @Column)
                 + N' DEFAULT 0 FOR ' + QUOTENAME(@Column) + N';'
        WHEN @Type IN (N'nvarchar', N'varchar', N'nchar', N'char')
            THEN N'ALTER TABLE app.Assignment ADD CONSTRAINT ' + QUOTENAME(N'DF_Assignment_' + @Column)
                 + N' DEFAULT N'''' FOR ' + QUOTENAME(@Column) + N';'
    END;
    IF @Sql IS NULL
        THROW 50140, N'140: app.Assignment has a NOT NULL column of a type this migration cannot default.', 1;
    EXEC sys.sp_executesql @Sql;
    FETCH NEXT FROM extra INTO @Column, @Type;
END;
CLOSE extra;
DEALLOCATE extra;
GO

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'app.Assignment')
                                       AND name = N'Status' AND default_object_id = 0)
    ALTER TABLE app.Assignment ADD CONSTRAINT DF_Assignment_Status DEFAULT N'Open' FOR [Status];
GO

UPDATE app.Assignment
SET [Status] = N'Open'
WHERE [Status] IS NULL OR [Status] NOT IN (N'Open', N'OnHold', N'Done');
PRINT CONCAT(N'140: assignment statuses set to Open: ', @@ROWCOUNT);
GO

IF OBJECT_ID(N'app.CK_Assignment_Status', N'C') IS NULL
    ALTER TABLE app.Assignment ADD CONSTRAINT CK_Assignment_Status
        CHECK ([Status] IN (N'Open', N'OnHold', N'Done'));
GO

-- ProjectId NULL is allowed by 130. Changing a column's nullability needs every index and foreign
-- key on it dropped first; 130's own are put back below.
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'app.Assignment')
                                       AND name = N'ProjectId' AND is_nullable = 0)
BEGIN
    DECLARE @Drop NVARCHAR(MAX) = N'';
    SELECT @Drop += N'DROP INDEX ' + QUOTENAME(i.name) + N' ON app.Assignment;'
    FROM sys.indexes AS i
    WHERE i.object_id = OBJECT_ID(N'app.Assignment') AND i.is_primary_key = 0
      AND EXISTS (SELECT 1 FROM sys.index_columns AS ic
                  JOIN sys.columns AS c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                  WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND c.name = N'ProjectId');
    SELECT @Drop += N'ALTER TABLE app.Assignment DROP CONSTRAINT ' + QUOTENAME(fk.name) + N';'
    FROM sys.foreign_keys AS fk
    JOIN sys.foreign_key_columns AS fkc ON fkc.constraint_object_id = fk.object_id
    JOIN sys.columns AS c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
    WHERE fk.parent_object_id = OBJECT_ID(N'app.Assignment') AND c.name = N'ProjectId';
    EXEC sys.sp_executesql @Drop;
    ALTER TABLE app.Assignment ALTER COLUMN ProjectId INT NULL;
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_key_columns AS fkc
               JOIN sys.columns AS c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
               WHERE fkc.parent_object_id = OBJECT_ID(N'app.Assignment') AND c.name = N'ProjectId')
    ALTER TABLE app.Assignment ADD CONSTRAINT FK_Assignment_Project
        FOREIGN KEY (ProjectId) REFERENCES app.Project (ProjectId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Assignment_Entity_Person' AND object_id = OBJECT_ID(N'app.Assignment'))
    CREATE UNIQUE INDEX UX_Assignment_Entity_Person ON app.Assignment (EntityName, EntityId, PersonId)
        WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Assignment_Person' AND object_id = OBJECT_ID(N'app.Assignment'))
    CREATE INDEX IX_Assignment_Person ON app.Assignment (PersonId, [Status], DueDate)
        INCLUDE (ProjectId, EntityName, EntityId, EffortHours)
        WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Assignment_Project' AND object_id = OBJECT_ID(N'app.Assignment'))
    CREATE INDEX IX_Assignment_Project ON app.Assignment (ProjectId, EntityName, EntityId)
        INCLUDE (PersonId, [Status])
        WHERE IsDeleted = 0;
GO
