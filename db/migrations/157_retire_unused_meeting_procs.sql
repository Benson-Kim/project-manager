-- Retire unused meeting and note read/write procedures superseded by workspace/parent queries.
-- Safe to run regardless of whether any procedure was already dropped.
USE ProjectManager;
GO

DROP PROCEDURE IF EXISTS dbo.usp_MeetingAgendaItem_GetById;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingAgendaItem_List;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingDiscussionPoint_GetById;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingDiscussionPoint_List;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingActionItem_GetById;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingActionItem_List;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingParticipant_Create;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingParticipant_GetById;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingParticipant_List;
DROP PROCEDURE IF EXISTS dbo.usp_MeetingParticipant_Update;
DROP PROCEDURE IF EXISTS dbo.usp_NoteTab_List;
GO
