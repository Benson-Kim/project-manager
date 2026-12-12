-- usp_TodoItemColumn_Move — move an added register column one place left (@Direction -1) or
--   right (+1) among the added columns (ADR-0067). At either end it changes nothing.
-- Access: Contributor + todo-items:update. A stale @RowVer answers 409.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItemColumn_Move
    @TodoItemColumnId INT,
    @Direction           INT,
    @RowVer              BIGINT,
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @CurrentVer BIGINT, @DisplayName NVARCHAR(255);
    SELECT @Found = 1, @ProjectId = ProjectId, @CurrentVer = CAST(RowVer AS BIGINT), @DisplayName = NULLIF(LEFT(Name, 255), N'')
    FROM app.TodoItemColumn WHERE TodoItemColumnId = @TodoItemColumnId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Column not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'todo-items:update', @AllowProjectless = 1;

    IF @Direction IS NULL OR @Direction NOT IN (-1, 1)
        THROW 50004, N'VALIDATION:A column moves one place at a time', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    BEGIN TRAN;

    EXEC dbo.usp_TodoItemColumn_LockSpace @ProjectId = @ProjectId;
    -- A rename or delete that took the lock first has changed the version read above.
    IF NOT EXISTS (SELECT 1 FROM app.TodoItemColumn
                   WHERE TodoItemColumnId = @TodoItemColumnId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer)
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    DECLARE @Order TABLE (ColumnId INT PRIMARY KEY, Place INT NOT NULL);
    INSERT INTO @Order (ColumnId, Place)
    SELECT TodoItemColumnId, ROW_NUMBER() OVER (ORDER BY SortOrder, TodoItemColumnId)
    FROM app.TodoItemColumn WHERE ISNULL(ProjectId, 0) = ISNULL(@ProjectId, 0) AND IsDeleted = 0;

    DECLARE @Place INT = (SELECT Place FROM @Order WHERE ColumnId = @TodoItemColumnId);
    DECLARE @OtherId INT = (SELECT ColumnId FROM @Order WHERE Place = @Place + @Direction);

    IF @OtherId IS NOT NULL
    BEGIN
        UPDATE @Order SET Place = @Place + @Direction WHERE ColumnId = @TodoItemColumnId;
        UPDATE @Order SET Place = @Place WHERE ColumnId = @OtherId;

        UPDATE c SET SortOrder = o.Place, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
        FROM app.TodoItemColumn c JOIN @Order o ON o.ColumnId = c.TodoItemColumnId
        WHERE c.SortOrder <> o.Place OR c.TodoItemColumnId IN (@TodoItemColumnId, @OtherId);

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, @ProjectId, N'Move', N'app.TodoItemColumn', CAST(@TodoItemColumnId AS NVARCHAR(64)),
                @DisplayName,
                (SELECT @Direction AS direction FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END;

    COMMIT;

    SELECT TodoItemColumnId, Name, Kind, SortOrder, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.TodoItemColumn WHERE ISNULL(ProjectId, 0) = ISNULL(@ProjectId, 0) AND IsDeleted = 0
    ORDER BY SortOrder, TodoItemColumnId;
END;
GO
