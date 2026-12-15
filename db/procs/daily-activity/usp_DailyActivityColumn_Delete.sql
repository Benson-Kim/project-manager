-- usp_DailyActivityColumn_Delete — take an added column off the activity register (ADR-0067).
--   Soft: the column, its options and its values stay in their tables under the column's id, so
--   restoring the column brings every value back; nothing reads them meanwhile.
-- Access: Manager + daily-activities:delete. A stale @RowVer answers 409. Audits how many values it hid.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityColumn_Delete
    @DailyActivityColumnId INT,
    @RowVer              BIGINT,
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @CurrentVer BIGINT, @DisplayName NVARCHAR(255);
    SELECT @Found = 1, @ProjectId = ProjectId, @CurrentVer = CAST(RowVer AS BIGINT), @DisplayName = NULLIF(LEFT(Name, 255), N'')
    FROM app.DailyActivityColumn WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Column not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'daily-activities:delete', @AllowProjectless = 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    BEGIN TRAN;

    UPDATE app.DailyActivityColumn
    SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
    WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    DECLARE @Kept INT = (SELECT COUNT(*) FROM app.DailyActivityCell WHERE DailyActivityColumnId = @DailyActivityColumnId);

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Delete', N'app.DailyActivityColumn', CAST(@DailyActivityColumnId AS NVARCHAR(64)),
            @DisplayName,
            (SELECT @Kept AS valuesHidden FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;
END;
GO
