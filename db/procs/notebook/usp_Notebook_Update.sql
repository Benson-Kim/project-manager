-- usp_Notebook_Update — rename a notebook (ADR-0084); RowVer-guarded (CONFLICT 50002 when stale);
-- audits in-transaction; returns the row.
-- Access: Contributor on the notebook's project, or a per-person grant (notes:update, ADR-0024).
-- VALIDATION 50004: a blank title.
-- Entity app.Notebook (the level above a note). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Notebook_Update
    @NotebookId  INT,
    @Title       NVARCHAR(255) = NULL,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Title = NULLIF(TRIM(@Title), N'');
    IF @Title IS NULL
        THROW 50004, N'VALIDATION:Title is required', 1;

    BEGIN TRAN;

    DECLARE @RowProjectId INT, @Found BIT = 0;
    SELECT @RowProjectId = ProjectId, @Found = 1
    FROM app.Notebook WITH (UPDLOCK, HOLDLOCK)
    WHERE NotebookId = @NotebookId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Notebook not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Notebook not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'notes:update', @AllowProjectless = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NotebookId, ProjectId, [Title], [SortOrder]
         FROM app.Notebook WHERE NotebookId = @NotebookId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Notebook SET
        [Title]      = @Title,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE NotebookId = @NotebookId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Notebook WHERE NotebookId = @NotebookId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Notebook not found', 1;
        THROW 50002, N'CONFLICT:Notebook was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.Notebook', CAST(@NotebookId AS NVARCHAR(64)), @RowProjectId, @Title, @Before,
            (SELECT NotebookId, ProjectId, [Title], [SortOrder]
             FROM app.Notebook WHERE NotebookId = @NotebookId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT NotebookId, ProjectId, [Title], [SortOrder], CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Notebook WHERE NotebookId = @NotebookId;
END;
GO
