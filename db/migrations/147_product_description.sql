-- 147_product_description.sql — the product register (ADR-0094).
--   app.ProductDescription: the PRINCE2 description of one product of the plan. A product is a
--     key deliverable, so the title and the work package are read from the breakdown and never
--     copied here. One live description per deliverable. Owner and approver are a directory person
--     or a typed name, never both (ADR-0083), so a body such as the project board can approve.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.ProductDescription', N'U') IS NULL
BEGIN
    CREATE TABLE app.ProductDescription (
        ProductDescriptionId   INT              IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_ProductDescription PRIMARY KEY,
        ProjectId              INT              NOT NULL
            CONSTRAINT FK_ProductDescription_Project REFERENCES app.Project (ProjectId),
        KeyDeliverableId       INT              NOT NULL
            CONSTRAINT FK_ProductDescription_KeyDeliverable
            REFERENCES app.KeyDeliverable (KeyDeliverableId),
        ProductType            NVARCHAR(20)     NOT NULL
            CONSTRAINT DF_ProductDescription_ProductType DEFAULT N'Specialist'
            CONSTRAINT CK_ProductDescription_ProductType
            CHECK (ProductType IN (N'Specialist', N'Management', N'Quality')),
        StageId                INT              NULL
            CONSTRAINT FK_ProductDescription_Stage REFERENCES app.ProjectStage (StageId),
        OwnerPersonId          INT              NULL
            CONSTRAINT FK_ProductDescription_OwnerPerson REFERENCES app.Person (PersonId),
        OwnerName              NVARCHAR(255)    NULL,
        ApproverPersonId       INT              NULL
            CONSTRAINT FK_ProductDescription_ApproverPerson REFERENCES app.Person (PersonId),
        ApproverName           NVARCHAR(255)    NULL,
        QualityMethod          NVARCHAR(150)    NULL,
        TargetDate             DATE             NULL,
        [Status]               NVARCHAR(30)     NOT NULL
            CONSTRAINT DF_ProductDescription_Status DEFAULT N'Planned'
            CONSTRAINT CK_ProductDescription_Status
            CHECK ([Status] IN (N'Planned', N'In development', N'In quality review', N'Approved')),
        AcceptanceCriteria     NVARCHAR(4000)   NOT NULL,
        ExportUid              UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_ProductDescription_ExportUid DEFAULT NEWID(),
        IsDeleted              BIT              NOT NULL
            CONSTRAINT DF_ProductDescription_IsDeleted DEFAULT 0,
        DeletedAtUtc           DATETIME2        NULL,
        DeletedBy              INT              NULL
            CONSTRAINT FK_ProductDescription_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc           DATETIME2        NOT NULL
            CONSTRAINT DF_ProductDescription_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy              INT              NOT NULL
            CONSTRAINT FK_ProductDescription_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc           DATETIME2        NULL,
        UpdatedBy              INT              NULL
            CONSTRAINT FK_ProductDescription_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer                 ROWVERSION       NOT NULL,
        CONSTRAINT CK_ProductDescription_OneOwner
            CHECK (OwnerPersonId IS NULL OR OwnerName IS NULL),
        CONSTRAINT CK_ProductDescription_OneApprover
            CHECK (ApproverPersonId IS NULL OR ApproverName IS NULL),
        CONSTRAINT CK_ProductDescription_AcceptanceCriteria
            CHECK (LEN(AcceptanceCriteria) > 0)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProductDescription_Project'
                 AND object_id = OBJECT_ID(N'app.ProductDescription'))
    CREATE INDEX IX_ProductDescription_Project
        ON app.ProductDescription (ProjectId, [Status]) INCLUDE (ProductType)
        WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ProductDescription_KeyDeliverable'
                 AND object_id = OBJECT_ID(N'app.ProductDescription'))
    CREATE UNIQUE INDEX UX_ProductDescription_KeyDeliverable
        ON app.ProductDescription (KeyDeliverableId) WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ProductDescription_Project_ExportUid'
                 AND object_id = OBJECT_ID(N'app.ProductDescription'))
    CREATE UNIQUE INDEX UX_ProductDescription_Project_ExportUid
        ON app.ProductDescription (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProductDescription_OwnerPerson'
                 AND object_id = OBJECT_ID(N'app.ProductDescription'))
    CREATE INDEX IX_ProductDescription_OwnerPerson
        ON app.ProductDescription (OwnerPersonId) WHERE IsDeleted = 0 AND OwnerPersonId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProductDescription_ApproverPerson'
                 AND object_id = OBJECT_ID(N'app.ProductDescription'))
    CREATE INDEX IX_ProductDescription_ApproverPerson
        ON app.ProductDescription (ApproverPersonId) WHERE IsDeleted = 0 AND ApproverPersonId IS NOT NULL;
GO
