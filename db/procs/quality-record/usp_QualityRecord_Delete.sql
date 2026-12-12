-- usp_QualityRecord_Delete — soft delete with rowversion concurrency + in-transaction audit.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.QualityRecord (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_QualityRecord_Delete
    @QualityRecordId INT,
    @RowVer          BIGINT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.QualityRecord WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Quality record not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:delete', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Project not found', 1;
    END

    -- RowVer check INSIDE the transaction so the concurrency guard is atomic with the UPDATE.
    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(RowVer AS BIGINT) FROM app.QualityRecord
         WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Quality record not found', 1;
    END
    IF @CurrentVer <> @RowVer
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONFLICT:Quality record was modified by someone else', 1;
    END

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT QualityRecordId, [ProjectId], KeyDeliverableId, StageId, QualityMethod,
                PlannedDate, CompletedDate, [Result], ApprovalDate, OffSpecIssueId
         FROM app.QualityRecord WHERE QualityRecordId = @QualityRecordId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.QualityRecord SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.QualityRecord
                       WHERE QualityRecordId = @QualityRecordId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Quality record not found', 1;
        THROW 50002, N'CONFLICT:Quality record was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.QualityRecord',
            CAST(@QualityRecordId AS NVARCHAR(64)), @Before);

    COMMIT;
END;
GO
