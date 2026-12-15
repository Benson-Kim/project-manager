-- usp_GovernanceReport_Delete — soft-delete one governance report.
-- A report released as Final is the record of a board decision, so it is never deleted (50004);
--   only a draft can be taken away. The document number a draft held is released with it, because
--   the unique index is filtered on IsDeleted = 0.
-- RowVer is checked on the lock and again in the UPDATE (50002).
-- Project ownership check: @ActorUserId must reach the report's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.GovernanceReport (migration 121). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_Delete
    @ReportId    INT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ProjectId INT, @ReportScope VARCHAR(10);
    SELECT @ProjectId = ProjectId, @ReportScope = VisibilityScope FROM app.GovernanceReport
    WHERE ReportId = @ReportId AND IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    -- An Internal report does not exist for an external member of its project.
    DECLARE @ScopeRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ScopeRole OUTPUT;
    IF EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ScopeRole, @ActorUserId, @ProjectId, @ReportScope)
               WHERE CanSee = 0)
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:delete', @AllowProjectless = 0;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    DECLARE @State NVARCHAR(10), @CurrentRowVer BIGINT;
    SELECT @State = ReleaseState, @CurrentRowVer = CAST(RowVer AS BIGINT)
    FROM app.GovernanceReport WITH (UPDLOCK, HOLDLOCK)
    WHERE ReportId = @ReportId AND IsDeleted = 0;

    IF @State IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    IF @State = N'Final'
        THROW 50004, N'VALIDATION:A report released as final cannot be deleted', 1;

    IF @CurrentRowVer <> @RowVer
        THROW 50002, N'STALE:This report changed while you were editing it', 1;

    UPDATE app.GovernanceReport
    SET IsDeleted    = 1,
        DeletedAtUtc = @Now,
        DeletedBy    = @ActorUserId
    WHERE ReportId = @ReportId
      AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'STALE:This report changed while you were editing it', 1;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Delete', N'app.GovernanceReport', CAST(@ReportId AS NVARCHAR(64)),
            (SELECT ReportId, [ProjectId], ReportType, DocumentNumber, ReleaseState
             FROM app.GovernanceReport WHERE ReportId = @ReportId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;
END;
GO
