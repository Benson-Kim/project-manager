-- usp_Note_CanAddFile — the upload handler's pre-check (ADR-0026 §3), run BEFORE it reads
-- any byte of the body: the actor must be allowed to add files to the note (Contributor +
-- 'notes:update', ADR-0021/0024; project-less notes allowed), so nobody else can
-- make the server receive 25 MB. Returns the note's ProjectId and the bytes its quota bucket
-- already holds (the project's live uploads; project-less rows isolate quota per actor) so the handler can
-- refuse an upload that cannot fit. usp_Note_AddFile re-checks both authoritatively.
-- THROW 50001 NOT_FOUND (note absent or deleted) | 50003 FORBIDDEN_ROW.
-- Entities app.Note, app.FileAttachment. Module: file-storage (F1).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Note_CanAddFile
    @NoteId INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = ProjectId
    FROM app.Note WITH (UPDLOCK, HOLDLOCK)
    WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    EXEC dbo.usp_Note_AssertAccess
         @NoteId = @NoteId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'notes:update';

    DECLARE @UsedBytes BIGINT =
        ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                WHERE IsDeleted = 0
                  AND ((@ProjectId IS NOT NULL AND ProjectId = @ProjectId)
                       OR (@ProjectId IS NULL AND ProjectId IS NULL AND CreatedBy = @ActorUserId))), 0);

    COMMIT;

    SELECT @ProjectId AS ProjectId,
           @UsedBytes AS UsedBytes;
END;
GO
