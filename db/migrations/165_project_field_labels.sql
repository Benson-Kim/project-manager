-- 165_project_field_labels.sql — the installation's own names for the four built-in yes/no fields
-- of a project. One row per renamed field; a field without a row has its original name.
-- The fields' columns, values, form names and procedure parameters never change.
-- Additive and idempotent.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.ProjectFieldLabel', N'U') IS NULL
    CREATE TABLE app.ProjectFieldLabel (
        FieldKey     VARCHAR(64) NOT NULL CONSTRAINT PK_ProjectFieldLabel PRIMARY KEY
            CONSTRAINT CK_ProjectFieldLabel_Key CHECK (FieldKey IN ('DO', 'DA', 'DAS', 'A1')),
        Label        NVARCHAR(80) NOT NULL CONSTRAINT CK_ProjectFieldLabel_Label CHECK (LEN(Label) > 0),
        CreatedAtUtc DATETIME2 NOT NULL CONSTRAINT DF_ProjectFieldLabel_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy    INT NOT NULL,
        UpdatedAtUtc DATETIME2 NULL,
        UpdatedBy    INT NULL,
        RowVer       ROWVERSION
    );
GO
