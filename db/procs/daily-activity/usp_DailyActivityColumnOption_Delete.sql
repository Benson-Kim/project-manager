-- usp_DailyActivityColumnOption_Delete — take a choice off a choice list (ADR-0067). Refused while any
--   live activity holds it, saying how many, so no value is ever left pointing at nothing; the
--   user picks another choice on those rows first. Soft, so the audit trail keeps its name.
-- Access: Manager + daily-activities:delete. A stale @RowVer answers 409.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityColumnOption_Delete
    @DailyActivityColumnOptionId INT,
    @RowVer                    BIGINT,
    @ActorUserId               INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @ColumnId INT, @CurrentVer BIGINT, @DisplayName NVARCHAR(255);
    SELECT @Found = 1, @ProjectId = ProjectId, @ColumnId = DailyActivityColumnId, @CurrentVer = CAST(RowVer AS BIGINT), @DisplayName = NULLIF(LEFT(Label, 255), N'')
    FROM app.DailyActivityColumnOption
    WHERE DailyActivityColumnOptionId = @DailyActivityColumnOptionId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Choice not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'daily-activities:delete', @AllowProjectless = 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Someone else changed this choice', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = DailyActivityColumnId FROM app.DailyActivityColumn WITH (UPDLOCK, HOLDLOCK)
    WHERE DailyActivityColumnId = @ColumnId;

    DECLARE @InUse INT = (
        SELECT COUNT(*) FROM app.DailyActivityCell v WITH (HOLDLOCK)
        JOIN app.DailyActivity r ON r.DailyActivityId = v.DailyActivityId AND r.IsDeleted = 0
        WHERE v.OptionId = @DailyActivityColumnOptionId);
    IF @InUse > 0
    BEGIN
        DECLARE @Msg NVARCHAR(200) = CONCAT(N'VALIDATION:', @InUse,
            CASE WHEN @InUse = 1 THEN N' activity holds' ELSE N' activities hold' END,
            N' this choice. Pick another choice on them first');
        THROW 50004, @Msg, 1;
    END;

    UPDATE app.DailyActivityColumnOption
    SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
    WHERE DailyActivityColumnOptionId = @DailyActivityColumnOptionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Someone else changed this choice', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName)
    VALUES (@ActorUserId, @ProjectId, N'Delete', N'app.DailyActivityColumnOption', CAST(@DailyActivityColumnOptionId AS NVARCHAR(64)), @DisplayName);

    COMMIT;
END;
GO
