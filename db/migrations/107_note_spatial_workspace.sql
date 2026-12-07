-- 107_note_spatial_workspace.sql — the notes workspace gains the level above a note, the page's
-- spatial layout and page review comments (ADR-0084).
--   app.Notebook: the shelf a note sits on. Project-scoped like a note, or project-less for the
--     shared space. Notes keep working without one: app.Note.NotebookId NULL reads as "ungrouped".
--   app.Note.NotebookId -> app.Notebook. FK_Note_Notebook is plain (a notebook and its notes may
--     sit in different projects only by a later move, which the procs refuse).
--   app.NoteTab.LayoutJson: the page's spatial document — block order, image placement and optics,
--     paired (bento) blocks, sticky notes and the page's typography. The HTML stays in Content, so
--     search, print and sanitising are unchanged. Same shape of decision as app.Whiteboard.BoardJson.
--   app.NoteTab.StatusKey: the page's review status chip.
--   app.NoteSection.PageNumberStyle: how the page footer numbers the pages of one tab.
--   app.NotePageComment + app.NotePageCommentReply: the reviews drawer. A comment may quote the
--     text it was raised on (QuoteText), which is a copy, not an anchor into the HTML.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.Notebook', N'U') IS NULL
BEGIN
    CREATE TABLE app.Notebook (
        NotebookId   INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_Notebook PRIMARY KEY,
        ProjectId    INT           NULL
            CONSTRAINT FK_Notebook_Project REFERENCES app.Project (ProjectId),
        [Title]      NVARCHAR(255) NOT NULL,
        [SortOrder]  INT           NOT NULL
            CONSTRAINT DF_Notebook_SortOrder DEFAULT 0,
        IsDeleted    BIT           NOT NULL
            CONSTRAINT DF_Notebook_IsDeleted DEFAULT 0,
        DeletedAtUtc DATETIME2     NULL,
        DeletedBy    INT           NULL
            CONSTRAINT FK_Notebook_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc DATETIME2     NOT NULL
            CONSTRAINT DF_Notebook_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy    INT           NOT NULL
            CONSTRAINT FK_Notebook_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc DATETIME2     NULL,
        UpdatedBy    INT           NULL
            CONSTRAINT FK_Notebook_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer       ROWVERSION    NOT NULL
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Notebook_ProjectId' AND object_id = OBJECT_ID(N'app.Notebook'))
    CREATE INDEX IX_Notebook_ProjectId ON app.Notebook (ProjectId, IsDeleted, [SortOrder]);
GO

IF COL_LENGTH(N'app.Note', N'NotebookId') IS NULL
    ALTER TABLE app.Note ADD NotebookId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Note_Notebook')
    ALTER TABLE app.Note ADD CONSTRAINT FK_Note_Notebook
        FOREIGN KEY (NotebookId) REFERENCES app.Notebook (NotebookId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Note_NotebookId' AND object_id = OBJECT_ID(N'app.Note'))
    CREATE INDEX IX_Note_NotebookId ON app.Note (NotebookId, IsDeleted) WHERE NotebookId IS NOT NULL;
GO

IF COL_LENGTH(N'app.NoteTab', N'LayoutJson') IS NULL
    ALTER TABLE app.NoteTab ADD LayoutJson NVARCHAR(MAX) NULL;
GO
IF COL_LENGTH(N'app.NoteTab', N'StatusKey') IS NULL
    ALTER TABLE app.NoteTab ADD StatusKey NVARCHAR(24) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_NoteTab_StatusKey')
    ALTER TABLE app.NoteTab ADD CONSTRAINT CK_NoteTab_StatusKey
        CHECK (StatusKey IS NULL OR StatusKey IN (N'draft', N'in-review', N'needs-revision', N'approved'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_NoteTab_LayoutJson')
    ALTER TABLE app.NoteTab ADD CONSTRAINT CK_NoteTab_LayoutJson
        CHECK (LayoutJson IS NULL OR ISJSON(LayoutJson) = 1);
GO

IF COL_LENGTH(N'app.NoteSection', N'PageNumberStyle') IS NULL
    ALTER TABLE app.NoteSection ADD PageNumberStyle NVARCHAR(24) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_NoteSection_PageNumberStyle')
    ALTER TABLE app.NoteSection ADD CONSTRAINT CK_NoteSection_PageNumberStyle
        CHECK (PageNumberStyle IS NULL
               OR PageNumberStyle IN (N'page-x-of-y', N'x-slash-y', N'roman', N'hidden'));
GO

IF OBJECT_ID(N'app.NotePageComment', N'U') IS NULL
BEGIN
    CREATE TABLE app.NotePageComment (
        NotePageCommentId INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_NotePageComment PRIMARY KEY,
        NoteTabId    INT            NOT NULL
            CONSTRAINT FK_NotePageComment_NoteTab REFERENCES app.NoteTab (NoteTabId),
        Body         NVARCHAR(2000) NOT NULL,
        QuoteText    NVARCHAR(400)  NULL,
        StatusKey    NVARCHAR(24)   NOT NULL
            CONSTRAINT DF_NotePageComment_StatusKey DEFAULT N'open',
        IsDeleted    BIT            NOT NULL
            CONSTRAINT DF_NotePageComment_IsDeleted DEFAULT 0,
        DeletedAtUtc DATETIME2      NULL,
        DeletedBy    INT            NULL
            CONSTRAINT FK_NotePageComment_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc DATETIME2      NOT NULL
            CONSTRAINT DF_NotePageComment_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy    INT            NOT NULL
            CONSTRAINT FK_NotePageComment_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc DATETIME2      NULL,
        UpdatedBy    INT            NULL
            CONSTRAINT FK_NotePageComment_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer       ROWVERSION     NOT NULL,
        CONSTRAINT CK_NotePageComment_StatusKey
            CHECK (StatusKey IN (N'open', N'approved', N'needs-revision', N'resolved'))
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_NotePageComment_NoteTabId' AND object_id = OBJECT_ID(N'app.NotePageComment'))
    CREATE INDEX IX_NotePageComment_NoteTabId
        ON app.NotePageComment (NoteTabId, IsDeleted, NotePageCommentId);
GO

IF OBJECT_ID(N'app.NotePageCommentReply', N'U') IS NULL
BEGIN
    CREATE TABLE app.NotePageCommentReply (
        NotePageCommentReplyId INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_NotePageCommentReply PRIMARY KEY,
        NotePageCommentId INT            NOT NULL
            CONSTRAINT FK_NotePageCommentReply_Comment REFERENCES app.NotePageComment (NotePageCommentId),
        Body         NVARCHAR(2000) NOT NULL,
        IsDeleted    BIT            NOT NULL
            CONSTRAINT DF_NotePageCommentReply_IsDeleted DEFAULT 0,
        DeletedAtUtc DATETIME2      NULL,
        DeletedBy    INT            NULL
            CONSTRAINT FK_NotePageCommentReply_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc DATETIME2      NOT NULL
            CONSTRAINT DF_NotePageCommentReply_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy    INT            NOT NULL
            CONSTRAINT FK_NotePageCommentReply_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc DATETIME2      NULL,
        UpdatedBy    INT            NULL
            CONSTRAINT FK_NotePageCommentReply_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer       ROWVERSION     NOT NULL
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_NotePageCommentReply_CommentId' AND object_id = OBJECT_ID(N'app.NotePageCommentReply'))
    CREATE INDEX IX_NotePageCommentReply_CommentId
        ON app.NotePageCommentReply (NotePageCommentId, IsDeleted, NotePageCommentReplyId);
GO
