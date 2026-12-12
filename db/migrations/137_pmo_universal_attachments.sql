-- 137_pmo_universal_attachments.sql — file attachments on eight more records (ADR-0091): a project,
-- a work-breakdown item, a requirement, a supplier, a meeting, a decision, a risk or issue, and a
-- board card. Each link table is shaped like app.DailyActivityFile (022): an owner holds many
-- attachments, an attachment belongs to one owner (UQ on FileAttachmentId), and soft delete lives
-- on app.FileAttachment, so a restored owner gets its files back with it.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.ProjectFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.ProjectFile (
        ProjectId        INT NOT NULL
            CONSTRAINT FK_ProjectFile_Project REFERENCES app.Project (ProjectId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_ProjectFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_ProjectFile PRIMARY KEY (ProjectId, FileAttachmentId),
        CONSTRAINT UQ_ProjectFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO

IF OBJECT_ID(N'app.KeyDeliverableFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.KeyDeliverableFile (
        KeyDeliverableId  INT NOT NULL
            CONSTRAINT FK_KeyDeliverableFile_KeyDeliverable REFERENCES app.KeyDeliverable (KeyDeliverableId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_KeyDeliverableFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_KeyDeliverableFile PRIMARY KEY (KeyDeliverableId, FileAttachmentId),
        CONSTRAINT UQ_KeyDeliverableFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO

IF OBJECT_ID(N'app.RequirementFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.RequirementFile (
        RequirementId    INT NOT NULL
            CONSTRAINT FK_RequirementFile_Requirement REFERENCES app.Requirement (RequirementId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_RequirementFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_RequirementFile PRIMARY KEY (RequirementId, FileAttachmentId),
        CONSTRAINT UQ_RequirementFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO

IF OBJECT_ID(N'app.SupplierFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.SupplierFile (
        SupplierId       INT NOT NULL
            CONSTRAINT FK_SupplierFile_Supplier REFERENCES app.Supplier (SupplierId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_SupplierFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_SupplierFile PRIMARY KEY (SupplierId, FileAttachmentId),
        CONSTRAINT UQ_SupplierFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO

IF OBJECT_ID(N'app.MeetingFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.MeetingFile (
        MeetingId        INT NOT NULL
            CONSTRAINT FK_MeetingFile_Meeting REFERENCES app.Meeting (MeetingId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_MeetingFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_MeetingFile PRIMARY KEY (MeetingId, FileAttachmentId),
        CONSTRAINT UQ_MeetingFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO

IF OBJECT_ID(N'app.DecisionFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.DecisionFile (
        DecisionId       INT NOT NULL
            CONSTRAINT FK_DecisionFile_Decision REFERENCES app.Decision (DecisionId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_DecisionFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_DecisionFile PRIMARY KEY (DecisionId, FileAttachmentId),
        CONSTRAINT UQ_DecisionFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO

IF OBJECT_ID(N'app.RiskIssueFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.RiskIssueFile (
        RiskIssueId      INT NOT NULL
            CONSTRAINT FK_RiskIssueFile_RiskIssue REFERENCES app.RiskIssue (RiskIssueId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_RiskIssueFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_RiskIssueFile PRIMARY KEY (RiskIssueId, FileAttachmentId),
        CONSTRAINT UQ_RiskIssueFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO

IF OBJECT_ID(N'app.BoardCardFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.BoardCardFile (
        BoardCardId      INT NOT NULL
            CONSTRAINT FK_BoardCardFile_BoardCard REFERENCES app.BoardCard (BoardCardId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_BoardCardFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_BoardCardFile PRIMARY KEY (BoardCardId, FileAttachmentId),
        CONSTRAINT UQ_BoardCardFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO
