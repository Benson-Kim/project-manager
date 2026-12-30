-- usp_Note_MoveToNotebook — put a note on a shelf, or take it off one (@NotebookId NULL)
-- (ADR-0084); RowVer-guarded (CONFLICT 50002 when stale); audits in-transaction; returns the row.
-- A note and its notebook must sit in the same project (or both be project-less), so a move can
-- never carry a note out of the project whose people may read it.
-- Access: Contributor on the note's project, or a per-person grant (notes:update, ADR-0024).
-- VALIDATION 50004: the notebook is in another project.
-- Entity app.Note (source: tblNotes). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Note_MoveToNotebook
    @NoteId      INT,
    @NotebookId  INT = NULL,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    -- Lock app.Notebook before app.Note when moving onto a shelf so lock order matches usp_Notebook_Delete.
    DECLARE @ShelfProjectId INT, @ShelfFound BIT = 0;
    IF @NotebookId IS NOT NULL
    BEGIN
        SELECT @ShelfProjectId = ProjectId, @ShelfFound = 1
        FROM app.Notebook WITH (UPDLOCK, HOLDLOCK)
        WHERE NotebookId = @NotebookId AND IsDeleted = 0;
    END;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @NoteTitle NVARCHAR(255);
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope, @NoteTitle = [Title] FROM app.Note WITH (UPDLOCK, HOLDLOCK) WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'notes:update', @AllowProjectless = 1;

    IF @NotebookId IS NOT NULL
    BEGIN
        IF @ShelfFound = 0
            THROW 50001, N'NOT_FOUND:Notebook not found', 1;
        IF (@ShelfProjectId IS NULL AND @RowProjectId IS NOT NULL)
           OR (@ShelfProjectId IS NOT NULL AND @RowProjectId IS NULL)
           OR (@ShelfProjectId <> @RowProjectId)
            THROW 50004, N'VALIDATION:A note can only move to a notebook in its own project', 1;
    END;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NoteId, ProjectId, NotebookId, [Title]
         FROM app.Note WHERE NoteId = @NoteId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Note SET
        NotebookId   = @NotebookId,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE NoteId = @NoteId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Note WHERE NoteId = @NoteId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Note not found', 1;
        THROW 50002, N'CONFLICT:Note was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.Note', CAST(@NoteId AS NVARCHAR(64)), @RowProjectId, @NoteTitle, @Before,
            (SELECT NoteId, ProjectId, NotebookId, [Title]
             FROM app.Note WHERE NoteId = @NoteId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT NoteId, [ProjectId], NotebookId, [Title],
           OwnerName, OwnerPersonId, StatusKey, TargetDate, TagsJson, VisibilityScope,
           CreatedAtUtc, UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Note WHERE NoteId = @NoteId;
END;
GO
