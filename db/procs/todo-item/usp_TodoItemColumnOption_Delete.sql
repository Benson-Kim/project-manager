-- usp_TodoItemColumnOption_Delete — take a choice off a choice list (ADR-0067). Refused while any
--   live to-do holds it, saying how many, so no value is ever left pointing at nothing; the
--   user picks another choice on those rows first. Soft, so the audit trail keeps its name.
-- Access: Manager + todo-items:delete. A stale @RowVer answers 409.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItemColumnOption_Delete
    @TodoItemColumnOptionId INT,
    @RowVer                    BIGINT,
    @ActorUserId               INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @ColumnId INT, @CurrentVer BIGINT, @DisplayName NVARCHAR(255);
    SELECT @Found = 1, @ProjectId = ProjectId, @ColumnId = TodoItemColumnId, @CurrentVer = CAST(RowVer AS BIGINT), @DisplayName = NULLIF(LEFT(Label, 255), N'')
    FROM app.TodoItemColumnOption
    WHERE TodoItemColumnOptionId = @TodoItemColumnOptionId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Choice not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'todo-items:delete', @AllowProjectless = 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Someone else changed this choice', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = TodoItemColumnId FROM app.TodoItemColumn WITH (UPDLOCK, HOLDLOCK)
    WHERE TodoItemColumnId = @ColumnId;

    DECLARE @InUse INT = (
        SELECT COUNT(*) FROM app.TodoItemCell v WITH (HOLDLOCK)
        JOIN app.TodoItem r ON r.TodoItemId = v.TodoItemId AND r.IsDeleted = 0
        WHERE v.OptionId = @TodoItemColumnOptionId);
    IF @InUse > 0
    BEGIN
        DECLARE @Msg NVARCHAR(200) = CONCAT(N'VALIDATION:', @InUse,
            CASE WHEN @InUse = 1 THEN N' to-do holds' ELSE N' to-dos hold' END,
            N' this choice. Pick another choice on them first');
        THROW 50004, @Msg, 1;
    END;

    UPDATE app.TodoItemColumnOption
    SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
    WHERE TodoItemColumnOptionId = @TodoItemColumnOptionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Someone else changed this choice', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName)
    VALUES (@ActorUserId, @ProjectId, N'Delete', N'app.TodoItemColumnOption', CAST(@TodoItemColumnOptionId AS NVARCHAR(64)), @DisplayName);

    COMMIT;
END;
GO
