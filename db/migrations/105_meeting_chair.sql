-- 105_meeting_chair.sql — one participant of a meeting may be its chair (client note 2026-12-01).
--   IsChair: 0 for everyone else. UX_MeetingParticipant_Meeting_Chair keeps it to one live chair
--     per meeting, so the minutes always name a single person.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO
IF COL_LENGTH(N'app.MeetingParticipant', N'IsChair') IS NULL
    ALTER TABLE app.MeetingParticipant
        ADD IsChair BIT NOT NULL CONSTRAINT DF_MeetingParticipant_IsChair DEFAULT 0;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_MeetingParticipant_Meeting_Chair'
                 AND object_id = OBJECT_ID(N'app.MeetingParticipant'))
    CREATE UNIQUE INDEX UX_MeetingParticipant_Meeting_Chair
        ON app.MeetingParticipant (MeetingId)
        WHERE IsDeleted = 0 AND IsChair = 1 AND MeetingId IS NOT NULL;
GO
