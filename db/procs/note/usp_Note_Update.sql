-- usp_Note_Update — rename a notebook and set what the document panel keeps about it (owner,
-- status, target date and tags, ADR-0084), with rowversion concurrency (50002 CONFLICT) +
-- in-transaction audit.
-- Access: Contributor on the notebook's project, or a per-person grant (notes:update, ADR-0024).
-- VALIDATION 50004: a blank title; an unknown status; tags that are not a JSON array.
-- Entity app.Note (source: tblNotes). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Note_Update
    @NoteId          INT,
    @Title           NVARCHAR(255)  = NULL,
    @OwnerName       NVARCHAR(120)  = NULL,
    @StatusKey       NVARCHAR(24)   = NULL,
    @TargetDate      DATE           = NULL,
    @TagsJson        NVARCHAR(1000) = NULL,
    @VisibilityScope VARCHAR(10)    = NULL,
    @RowVer          BIGINT,
    @ActorUserId     INT,
    @OwnerPersonId   INT            = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Title = NULLIF(TRIM(@Title), N'');
    IF @Title IS NULL
        THROW 50004, N'VALIDATION:Title is required', 1;

    SET @OwnerName = NULLIF(TRIM(@OwnerName), N'');
    SET @StatusKey = NULLIF(TRIM(@StatusKey), N'');
    IF @StatusKey IS NOT NULL
       AND @StatusKey NOT IN (N'draft', N'in-review', N'approved', N'archived')
        THROW 50004, N'VALIDATION:Unknown note status', 1;

    SET @TagsJson = NULLIF(TRIM(@TagsJson), N'');
    IF @TagsJson IS NOT NULL AND ISJSON(@TagsJson) = 0
        THROW 50004, N'VALIDATION:Tags are not valid JSON', 1;

    SET @VisibilityScope = NULLIF(LTRIM(RTRIM(@VisibilityScope)), '');
    IF @VisibilityScope IS NOT NULL AND @VisibilityScope NOT IN ('Internal', 'Shared')
        THROW 50004, N'VALIDATION:VisibilityScope must be Internal or Shared', 1;

    BEGIN TRAN;

    DECLARE @RowProjectId INT, @CurrentScope VARCHAR(10);
    SELECT @RowProjectId = ProjectId, @CurrentScope = VisibilityScope FROM app.Note WITH (UPDLOCK, HOLDLOCK) WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @CurrentScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'notes:update', @AllowProjectless = 1;

    DECLARE @NextScope VARCHAR(10) = COALESCE(@VisibilityScope, @CurrentScope);
    IF @NextScope = 'Internal'
       AND @RowProjectId IS NOT NULL
       AND @ActorRole <> N'Admin'
       AND EXISTS (
           SELECT 1
           FROM app.ProjectAssignee pa
           WHERE pa.ProjectId = @RowProjectId
             AND pa.UserId = @ActorUserId
             AND pa.IsDeleted = 0
             AND pa.IsExternal = 1
       )
        THROW 50003, N'FORBIDDEN_ROW:External members cannot mark items internal', 1;

    DECLARE @OldOwnerPersonId INT, @OldOwnerName NVARCHAR(255);
    SELECT @OldOwnerPersonId = OwnerPersonId, @OldOwnerName = [OwnerName]
    FROM app.Note WHERE NoteId = @NoteId;
    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @OwnerName OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldOwnerPersonId, @StoredText = @OldOwnerName, @KeepText = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NoteId, [ProjectId], [Title], OwnerName, StatusKey, TargetDate, TagsJson, VisibilityScope
         FROM app.Note WHERE NoteId = @NoteId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Note SET
        [Title]         = @Title,
        OwnerName       = @OwnerName,
        OwnerPersonId   = @OwnerPersonId,
        StatusKey       = @StatusKey,
        TargetDate      = @TargetDate,
        TagsJson        = @TagsJson,
        VisibilityScope = @NextScope,
        UpdatedAtUtc    = SYSUTCDATETIME(),
        UpdatedBy       = @ActorUserId
    WHERE NoteId = @NoteId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Note WHERE NoteId = @NoteId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Note not found', 1;
        THROW 50002, N'CONFLICT:Note was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.Note', CAST(@NoteId AS NVARCHAR(64)), @RowProjectId, @Title, @Before,
            (SELECT NoteId, [ProjectId], [Title], OwnerName, StatusKey, TargetDate, TagsJson, VisibilityScope
             FROM app.Note WHERE NoteId = @NoteId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'note', @EntityId = @NoteId;

    COMMIT;

    SELECT NoteId,
           [ProjectId],
           NotebookId,
           [Title],
           OwnerName,
           OwnerPersonId,
           StatusKey,
           TargetDate,
           TagsJson,
           VisibilityScope,
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Note
    WHERE NoteId = @NoteId;
END;
GO
