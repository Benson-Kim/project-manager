-- usp_ResponsibilityMatrix_Delete — soft-deletes one matrix; its members and cells stay for the
--   audit trail and are no longer listed. NOT_FOUND 50001; Manager with stakeholders:delete
--   (FORBIDDEN_ROW 50003); stale RowVer CONFLICT 50002.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ResponsibilityMatrix_Delete
    @ProjectId INT,
    @ResponsibilityMatrixId INT,
    @RowVer BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'stakeholders:delete', @AllowProjectless = 0;

    DECLARE @MatrixName NVARCHAR(255);
    SELECT @MatrixName = NULLIF(LEFT(Name, 255), N'') FROM app.ResponsibilityMatrix
    WHERE ResponsibilityMatrixId = @ResponsibilityMatrixId AND ProjectId = @ProjectId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Matrix not found', 1;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ResponsibilityMatrixId, ProjectId, Name, FrameworkCode, RowKind
         FROM app.ResponsibilityMatrix WHERE ResponsibilityMatrixId = @ResponsibilityMatrixId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.ResponsibilityMatrix SET
        IsDeleted = 1,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE ResponsibilityMatrixId = @ResponsibilityMatrixId
      AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Matrix was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Delete', N'app.ResponsibilityMatrix', CAST(@ResponsibilityMatrixId AS NVARCHAR(64)), @MatrixName, @Before, NULL);

    COMMIT;
END
GO
