-- usp_ProductDescription_Delete — soft delete with rowversion concurrency and an in-transaction
--   audit (ADR-0094). The product stays in the plan; only its description goes.
-- Project ownership check: @ActorUserId must reach the row's project at Manager with
--   governance:delete (FORBIDDEN_ROW 50003). A description whose product the actor may not see is
--   NOT_FOUND to them.
-- Entity app.ProductDescription (migration 147). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProductDescription_Delete
    @ProductDescriptionId INT,
    @RowVer               BIGINT,
    @ActorUserId          INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.ProductDescription WHERE ProductDescriptionId = @ProductDescriptionId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Product description not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:delete', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Project not found', 1;
    END

    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(d.RowVer AS BIGINT)
         FROM app.ProductDescription AS d
         JOIN app.KeyDeliverable AS k ON k.KeyDeliverableId = d.KeyDeliverableId
         CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
         WHERE d.ProductDescriptionId = @ProductDescriptionId AND d.IsDeleted = 0 AND vis.CanSee = 1);
    IF @CurrentVer IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Product description not found', 1;
    END
    IF @CurrentVer <> @RowVer
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONFLICT:This product description was changed by someone else', 1;
    END

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ProductDescriptionId, ProjectId, KeyDeliverableId, ProductType, StageId,
                OwnerPersonId, OwnerName, ApproverPersonId, ApproverName, QualityMethod,
                TargetDate, [Status]
         FROM app.ProductDescription WHERE ProductDescriptionId = @ProductDescriptionId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.ProductDescription SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE ProductDescriptionId = @ProductDescriptionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This product description was changed by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.ProductDescription',
            CAST(@ProductDescriptionId AS NVARCHAR(64)), @Before);

    COMMIT;
END;
GO
