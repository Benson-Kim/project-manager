-- usp_TodoItemColumnOption_Rename — rename a choice (ADR-0067). The choice keeps its id, so every
--   to-do holding it, and every filter on it, follows the new name.
-- Access: Contributor + todo-items:update. A stale @RowVer answers 409. Audits old and new label.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItemColumnOption_Rename
    @TodoItemColumnOptionId INT,
    @Label                     NVARCHAR(200),
    @RowVer                    BIGINT,
    @ActorUserId               INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @ColumnId INT, @CurrentVer BIGINT, @Old NVARCHAR(80);
    SELECT @Found = 1, @ProjectId = o.ProjectId, @ColumnId = o.TodoItemColumnId,
           @CurrentVer = CAST(o.RowVer AS BIGINT), @Old = o.Label
    FROM app.TodoItemColumnOption o
    JOIN app.TodoItemColumn c ON c.TodoItemColumnId = o.TodoItemColumnId AND c.IsDeleted = 0
    WHERE o.TodoItemColumnOptionId = @TodoItemColumnOptionId AND o.IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Choice not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'todo-items:update', @AllowProjectless = 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Someone else changed this choice', 1;
    SET @Label = TRIM(@Label);
    IF @Label IS NULL OR LEN(@Label) = 0 OR LEN(@Label) > 80
        THROW 50004, N'VALIDATION:A choice has 1 to 80 characters', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = TodoItemColumnId FROM app.TodoItemColumn WITH (UPDLOCK, HOLDLOCK)
    WHERE TodoItemColumnId = @ColumnId;

    IF EXISTS (SELECT 1 FROM app.TodoItemColumnOption
               WHERE TodoItemColumnId = @ColumnId AND IsDeleted = 0
                 AND TodoItemColumnOptionId <> @TodoItemColumnOptionId
                 AND UPPER(Label) = UPPER(@Label))
        THROW 50005, N'DUPLICATE:This list already has that choice', 1;

    UPDATE app.TodoItemColumnOption SET Label = @Label, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE TodoItemColumnOptionId = @TodoItemColumnOptionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Someone else changed this choice', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Rename', N'app.TodoItemColumnOption', CAST(@TodoItemColumnOptionId AS NVARCHAR(64)),
            NULLIF(LEFT(@Label, 255), N''),
            (SELECT @Old AS label FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            (SELECT @Label AS label FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT TodoItemColumnOptionId AS id, Label AS label, CAST(RowVer AS BIGINT) AS rowVer
    FROM app.TodoItemColumnOption WHERE TodoItemColumnOptionId = @TodoItemColumnOptionId;
END;
GO
