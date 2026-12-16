-- usp_FinancialLine_SetStage - place a budget line in a management stage, or take it out of one
-- (migration 123). It is its own procedure rather than another parameter on usp_FinancialLine_Update
-- because the line's amounts are not being touched: the same reason usp_FinancialLine_ImportWbs
-- sets KeyDeliverableId on its own.
-- @StageId NULL clears the link. A stage must belong to the same project as the line's financial,
-- so a line can never be counted into another project's stage (VALIDATION 50004).
-- RowVer concurrency (CONFLICT 50002, NOT_FOUND 50001).
-- Access: Manager with 'financials:update' on the line's project (usp_Financial_AssertAccess).
-- Audited in-transaction; returns the row.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FinancialLine_SetStage
    @FinancialLineId INT,
    @StageId         INT = NULL,
    @RowVer          BIGINT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @FinancialId INT, @ProjectId INT;
    SELECT @FinancialId = l.FinancialId, @ProjectId = f.ProjectId
    FROM app.FinancialLine AS l
    JOIN app.Financial AS f ON f.FinancialId = l.FinancialId
    WHERE l.FinancialLineId = @FinancialLineId AND l.IsDeleted = 0 AND f.IsDeleted = 0;
    IF @FinancialId IS NULL
        THROW 50001, N'NOT_FOUND:Budget line not found', 1;

    EXEC dbo.usp_Financial_AssertAccess
         @FinancialId = @FinancialId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'financials:update';

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage WITH (UPDLOCK, HOLDLOCK)
                       WHERE StageId = @StageId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage does not belong to this project', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT * FROM dbo.ufn_FinancialLine_Row(@FinancialLineId) FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.FinancialLine
       SET StageId      = @StageId,
           UpdatedAtUtc = SYSUTCDATETIME(),
           UpdatedBy    = @ActorUserId
     WHERE FinancialLineId = @FinancialLineId AND IsDeleted = 0
       AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.FinancialLine
                       WHERE FinancialLineId = @FinancialLineId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Budget line not found', 1;
        THROW 50002, N'CONFLICT:This budget line changed while you were editing it', 1;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.FinancialLine', CAST(@FinancialLineId AS NVARCHAR(64)),
            @Before,
            (SELECT * FROM dbo.ufn_FinancialLine_Row(@FinancialLineId) FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT * FROM dbo.ufn_FinancialLine_Row(@FinancialLineId);
END;
GO
