-- usp_NoteTab_Reorder — put a notebook's pages in the order of @OrderJson (ADR-0035):
-- [{"id": <NoteTabId>, "rowVer": <RowVer>}, ...], first = position 1.
-- The list must name every live page of the notebook exactly once, each at the RowVer the client
-- read. The notebook row is locked (UPDLOCK, HOLDLOCK) and the pages are read under UPDLOCK,
-- HOLDLOCK inside the transaction, so a concurrent add, delete, save or reorder makes this one
-- fail (CONFLICT 50002) instead of interleaving. An id of another notebook fails the same way.
-- VALIDATION 50004: not a JSON array, an entry without a numeric id and rowVer, a repeated id, or
--   more than 500 entries.
-- Access: Contributor on the notebook's project, or a per-person grant (notes:update, ADR-0024).
-- Returns the notebook's live pages in their new order.
-- Entity app.NoteTab (titled pages per checklist rows 17-20). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NoteTab_Reorder
    @NoteId      INT,
    @OrderJson   NVARCHAR(MAX),
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF ISJSON(@OrderJson) = 0 OR LEFT(TRIM(@OrderJson), 1) <> N'['
        THROW 50004, N'VALIDATION:OrderJson must be a JSON array', 1;

    DECLARE @Order TABLE (Position INT NOT NULL, Id INT NULL, RowVer BIGINT NULL);
    INSERT INTO @Order (Position, Id, RowVer)
    SELECT CAST(j.[key] AS INT) + 1, TRY_CAST(v.Id AS INT), TRY_CAST(v.RowVer AS BIGINT)
    FROM OPENJSON(@OrderJson) AS j
    OUTER APPLY OPENJSON(CASE WHEN j.[type] = 5 THEN j.[value] END)
        WITH (Id NVARCHAR(30) N'$.id', RowVer NVARCHAR(30) N'$.rowVer') AS v;

    IF EXISTS (SELECT 1 FROM @Order WHERE Id IS NULL OR RowVer IS NULL)
       OR (SELECT COUNT(*) FROM @Order) > 500
       OR (SELECT COUNT(*) FROM @Order) <> (SELECT COUNT(DISTINCT Id) FROM @Order)
        THROW 50004, N'VALIDATION:OrderJson must list each page once as {id, rowVer}', 1;

    BEGIN TRAN;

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

    DECLARE @Siblings TABLE (Id INT PRIMARY KEY, SortOrder INT NOT NULL, RowVer BIGINT NOT NULL);
    INSERT INTO @Siblings (Id, SortOrder, RowVer)
    SELECT NoteTabId, [SortOrder], CAST(RowVer AS BIGINT)
    FROM app.NoteTab WITH (UPDLOCK, HOLDLOCK)
    WHERE NoteId = @NoteId AND IsDeleted = 0;

    IF (SELECT COUNT(*) FROM @Siblings) <> (SELECT COUNT(*) FROM @Order)
       OR EXISTS (SELECT 1 FROM @Order AS o
                  WHERE NOT EXISTS (SELECT 1 FROM @Siblings AS s WHERE s.Id = o.Id AND s.RowVer = o.RowVer))
        THROW 50002, N'CONFLICT:The pages were changed by someone else', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT Id AS id, SortOrder FROM @Siblings ORDER BY SortOrder, Id FOR JSON PATH);

    UPDATE t SET
        [SortOrder]  = o.Position,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    FROM app.NoteTab AS t
    JOIN @Order AS o ON o.Id = t.NoteTabId
    JOIN @Siblings AS s ON s.Id = t.NoteTabId
    WHERE t.[SortOrder] <> o.Position;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'ReorderPages', N'app.Note', CAST(@NoteId AS NVARCHAR(64)), @RowProjectId, @NoteTitle, @Before,
            (SELECT o.Id AS id, o.Position AS SortOrder FROM @Order AS o ORDER BY o.Position FOR JSON PATH));

    COMMIT;

    SELECT NoteTabId,
           [NoteId],
           NoteSectionId,
           @RowProjectId AS ProjectId,
           [Title],
           [Content],
           LayoutJson,
           StatusKey,
           [SortOrder],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.NoteTab
    WHERE NoteId = @NoteId AND IsDeleted = 0
    ORDER BY [SortOrder], NoteTabId;
END;
GO
