-- usp_NoteSection_Update — rename a tab and set how its pages are numbered (ADR-0053, ADR-0084);
-- RowVer-guarded (CONFLICT 50002 when stale); audits in-transaction; returns the row.
-- The project is the tab's note's.
-- Access: Contributor on the note's project, or a per-person grant (notes:update, ADR-0024).
-- VALIDATION 50004: a blank title; an unknown page-number style.
-- Entity app.NoteSection (tabs of pages). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NoteSection_Update
    @NoteSectionId   INT,
    @Title           NVARCHAR(255) = NULL,
    @PageNumberStyle NVARCHAR(24)  = NULL,
    @RowVer        BIGINT,
    @ActorUserId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Title = NULLIF(TRIM(@Title), N'');
    IF @Title IS NULL
        THROW 50004, N'VALIDATION:Title is required', 1;

    SET @PageNumberStyle = NULLIF(TRIM(@PageNumberStyle), N'');
    IF @PageNumberStyle IS NOT NULL
       AND @PageNumberStyle NOT IN (N'page-x-of-y', N'x-slash-y', N'roman', N'hidden')
        THROW 50004, N'VALIDATION:Unknown page-number style', 1;

    BEGIN TRAN;

    DECLARE @NoteId INT =
        (SELECT NoteId FROM app.NoteSection WHERE NoteSectionId = @NoteSectionId AND IsDeleted = 0);
    IF @NoteId IS NULL
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    DECLARE @Locked INT;
    SELECT @Locked = NoteId FROM app.Note WITH (UPDLOCK, HOLDLOCK)
    WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10);
    SELECT @RowProjectId = n.ProjectId, @VisibilityScope = n.VisibilityScope
    FROM app.NoteSection AS s
    JOIN app.Note AS n ON n.NoteId = s.NoteId AND n.IsDeleted = 0
    WHERE s.NoteSectionId = @NoteSectionId AND s.IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'notes:update', @AllowProjectless = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NoteSectionId, [NoteId], [Title], PageNumberStyle, [SortOrder]
         FROM app.NoteSection WHERE NoteSectionId = @NoteSectionId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.NoteSection SET
        [Title]         = @Title,
        PageNumberStyle = @PageNumberStyle,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE NoteSectionId = @NoteSectionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.NoteSection WHERE NoteSectionId = @NoteSectionId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:NoteSection not found', 1;
        THROW 50002, N'CONFLICT:NoteSection was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.NoteSection', CAST(@NoteSectionId AS NVARCHAR(64)), @RowProjectId, @Title, @Before,
            (SELECT NoteSectionId, [NoteId], [Title], PageNumberStyle, [SortOrder]
             FROM app.NoteSection WHERE NoteSectionId = @NoteSectionId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT NoteSectionId,
           [NoteId],
           @RowProjectId AS ProjectId,
           [Title],
           PageNumberStyle,
           [SortOrder],
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.NoteSection
    WHERE NoteSectionId = @NoteSectionId;
END;
GO
