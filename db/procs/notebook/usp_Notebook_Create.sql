-- usp_Notebook_Create — a new shelf for notes (ADR-0084). Audits in-transaction; returns the row.
-- A NULL @ProjectId makes a notebook in the project-less shared space (migration 039).
-- Access: Contributor on the project, or a per-person grant (notes:create, ADR-0024).
-- VALIDATION 50004: a blank title.
-- Entity app.Notebook (the level above a note). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Notebook_Create
    @ProjectId   INT = NULL,
    @Title       NVARCHAR(255) = NULL,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Title = NULLIF(TRIM(@Title), N'');
    IF @Title IS NULL
        THROW 50004, N'VALIDATION:Title is required', 1;

    BEGIN TRAN;

    IF @ProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'notes:create', @AllowProjectless = 1;

    DECLARE @SortOrder INT =
        ISNULL((SELECT MAX([SortOrder]) + 1 FROM app.Notebook WITH (UPDLOCK, HOLDLOCK)
                WHERE IsDeleted = 0
                  AND (ProjectId = @ProjectId OR (ProjectId IS NULL AND @ProjectId IS NULL))), 0);

    INSERT INTO app.Notebook (ProjectId, [Title], [SortOrder], CreatedBy)
    VALUES (@ProjectId, @Title, @SortOrder, @ActorUserId);

    DECLARE @NotebookId INT = CAST(SCOPE_IDENTITY() AS INT);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.Notebook', CAST(@NotebookId AS NVARCHAR(64)), @ProjectId, @Title, NULL,
            (SELECT NotebookId, ProjectId, [Title], [SortOrder]
             FROM app.Notebook WHERE NotebookId = @NotebookId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT NotebookId, ProjectId, [Title], [SortOrder], CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Notebook WHERE NotebookId = @NotebookId;
END;
GO
