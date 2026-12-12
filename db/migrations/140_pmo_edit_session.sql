-- 140_pmo_edit_session.sql — who has an editor open right now (ADR-0092).
--   app.EditSession holds one row per open editor tab (ClientId) per person on one record: a
--   whiteboard, a process diagram, a note page or a meeting's minutes. The tab renews its row every
--   15 seconds; a row not renewed for 45 seconds is gone. Presence is advice only: it never locks a
--   record, and saves keep their row-version check.
--   EntityName values: 'whiteboard', 'bpmn-diagram', 'note-tab' (a note page), 'meeting' (its
--   minutes). The row holds no email and no content.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.EditSession', N'U') IS NULL
BEGIN
    CREATE TABLE app.EditSession (
        EditSessionId BIGINT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_EditSession PRIMARY KEY,
        EntityName    NVARCHAR(50)     NOT NULL,
        EntityId      INT              NOT NULL,
        UserId        INT              NOT NULL
            CONSTRAINT FK_EditSession_User REFERENCES auth.[User] (UserId),
        ClientId      UNIQUEIDENTIFIER NOT NULL,
        Mode          VARCHAR(4)       NOT NULL,
        LastSeenUtc   DATETIME2        NOT NULL
            CONSTRAINT DF_EditSession_LastSeenUtc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UX_EditSession_Client UNIQUE (EntityName, EntityId, UserId, ClientId),
        CONSTRAINT CK_EditSession_EntityName
            CHECK (EntityName IN (N'whiteboard', N'bpmn-diagram', N'note-tab', N'meeting')),
        CONSTRAINT CK_EditSession_Mode CHECK (Mode IN ('view', 'edit'))
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_EditSession_LastSeen' AND object_id = OBJECT_ID(N'app.EditSession')
)
    CREATE INDEX IX_EditSession_LastSeen
        ON app.EditSession (LastSeenUtc);
GO
