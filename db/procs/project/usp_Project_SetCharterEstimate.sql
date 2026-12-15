-- usp_Project_SetCharterEstimate — set the charter's cost estimate (FinancingCost) on its own, so the
-- financial drift card can bring the charter in line with the plan or the WBS without resending the
-- whole charter.
-- Row-level access: the actor needs Manager on the project (dbo.usp_Project_AssertAccess;
--   FORBIDDEN_ROW 50003). The charter never takes per-person overrides, so no @Permission.
-- Concurrency: @RowVer must match the project's current version (CONFLICT 50002).
-- @FinancingCost is 0 to 999,999,999,999.99 with at most two decimals (VALIDATION 50004).
-- Audited in-transaction with ProjectId and the project's name; returns the new figures and RowVer.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_SetCharterEstimate
    @ProjectId     INT,
    @FinancingCost DECIMAL(38, 10),
    @RowVer        BIGINT,
    @ActorUserId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @FinancingCost IS NULL OR @FinancingCost NOT BETWEEN 0 AND 999999999999.99
       OR @FinancingCost <> ROUND(@FinancingCost, 2)
        THROW 50004, N'VALIDATION:The estimate must be 0 to 999,999,999,999.99 with at most two decimals', 1;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    BEGIN TRAN;

    DECLARE @CurrentVer BIGINT, @ProjectName NVARCHAR(255);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @ProjectName = ProjectName
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ProjectId, FinancingCost, RecurrentCost
         FROM app.Project WHERE ProjectId = @ProjectId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Project SET
        FinancingCost = CAST(@FinancingCost AS MONEY),
        UpdatedAtUtc  = SYSUTCDATETIME(),
        UpdatedBy     = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.Project', CAST(@ProjectId AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@ProjectName)), 255), N''), @Before,
            (SELECT ProjectId, FinancingCost, RecurrentCost
             FROM app.Project WHERE ProjectId = @ProjectId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT ProjectId,
           CAST(FinancingCost AS DECIMAL(19, 2)) AS FinancingCost,
           CAST(RecurrentCost AS DECIMAL(19, 2)) AS RecurrentCost,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Project
    WHERE ProjectId = @ProjectId;
END;
GO
