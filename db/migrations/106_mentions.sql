-- 106_mentions.sql — who a record names with @ (client note 2026-12-01).
--   One row per stakeholder named in one record, written from the saved text, so the text stays
--     the truth and the rows are only an index of it.
--   ProjectId: the project the record belongs to. A mention is only ever written for a stakeholder
--     of that same project (usp_Mention_Set checks it), so no mention can address somebody on a
--     project the writer cannot see.
--   EntityName / EntityId: the record the mention is in, named as the audit log names it.
--   MeetingId: the meeting to open, when the record belongs to one; NULL otherwise.
--   UX_Mention_Record_Stakeholder: one live row per person per record — a name written twice in the
--     same box is one mention.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO
IF OBJECT_ID(N'app.Mention', N'U') IS NULL
BEGIN
    CREATE TABLE app.Mention (
    MentionId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Mention PRIMARY KEY,
    [ProjectId]   INT NOT NULL CONSTRAINT FK_Mention_Project_ProjectId REFERENCES app.Project(ProjectId),
    [StakeholderId] INT NOT NULL CONSTRAINT FK_Mention_Stakeholder_StakeholderId REFERENCES app.Stakeholder(StakeholderId),
    [EntityName]  NVARCHAR(100) NOT NULL,
    [EntityId]    INT NOT NULL,
    [MeetingId]   INT NULL CONSTRAINT FK_Mention_Meeting_MeetingId REFERENCES app.Meeting(MeetingId),
    IsDeleted     BIT NOT NULL CONSTRAINT DF_Mention_IsDeleted DEFAULT 0,
    DeletedAtUtc  DATETIME2 NULL,
    DeletedBy     INT NULL,
    CreatedAtUtc  DATETIME2 NOT NULL CONSTRAINT DF_Mention_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
    CreatedBy     INT NOT NULL,
    RowVer        ROWVERSION
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Mention_Record_Stakeholder'
                 AND object_id = OBJECT_ID(N'app.Mention'))
    CREATE UNIQUE INDEX UX_Mention_Record_Stakeholder
        ON app.Mention ([EntityName], [EntityId], [StakeholderId])
        WHERE IsDeleted = 0;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Mention_Stakeholder'
                 AND object_id = OBJECT_ID(N'app.Mention'))
    CREATE INDEX IX_Mention_Stakeholder
        ON app.Mention ([StakeholderId], IsDeleted)
        INCLUDE ([ProjectId], [EntityName], [EntityId], [MeetingId]);
GO
