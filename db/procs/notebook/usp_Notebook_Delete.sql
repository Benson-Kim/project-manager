-- usp_Notebook_Delete — soft-delete a notebook (ADR-0084); RowVer-guarded (CONFLICT 50002);
-- audits in-transaction. Its notes are kept and become ungrouped, so nothing a person wrote is
-- lost with the shelf it sat on.
-- Access: Manager on the notebook's project, or a per-person grant (notes:delete, ADR-0024).
-- Entity app.Notebook (the level above a note). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Notebook_Delete
    @NotebookId  INT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @RowProjectId INT, @NotebookTitle NVARCHAR(255), @Found BIT = 0;
    SELECT @RowProjectId = ProjectId, @NotebookTitle = [Title], @Found = 1
    FROM app.Notebook WITH (UPDLOCK, HOLDLOCK)
    WHERE NotebookId = @NotebookId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Notebook not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Notebook not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'notes:delete', @AllowProjectless = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NotebookId, ProjectId, [Title], [SortOrder]
         FROM app.Notebook WHERE NotebookId = @NotebookId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Notebook SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NotebookId = @NotebookId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Notebook WHERE NotebookId = @NotebookId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Notebook not found', 1;
        THROW 50002, N'CONFLICT:Notebook was modified by someone else', 1;
    END

    UPDATE app.Note SET
        NotebookId   = NULL,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE NotebookId = @NotebookId AND IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Delete', N'app.Notebook', CAST(@NotebookId AS NVARCHAR(64)), @RowProjectId, @NotebookTitle, @Before, NULL);

    COMMIT;
END;
GO
