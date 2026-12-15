-- usp_ProductDescription_Update — change one product description with rowversion concurrency
--   (ADR-0094). Every field is written as sent: the form always sends the whole description.
-- Project ownership check: @ActorUserId must reach the row's project at Manager with
--   governance:update (FORBIDDEN_ROW 50003). A description whose product the actor may not see is
--   NOT_FOUND to them.
-- Entity app.ProductDescription (migration 147). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProductDescription_Update
    @ProductDescriptionId INT,
    @RowVer               BIGINT,
    @KeyDeliverableId     INT,
    @AcceptanceCriteria   NVARCHAR(MAX),
    @ProductType          NVARCHAR(20)  = N'Specialist',
    @StageId              INT           = NULL,
    @OwnerPersonId        INT           = NULL,
    @OwnerName            NVARCHAR(MAX) = NULL,
    @ApproverPersonId     INT           = NULL,
    @ApproverName         NVARCHAR(MAX) = NULL,
    @QualityMethod        NVARCHAR(MAX) = NULL,
    @TargetDate           DATE          = NULL,
    @Status               NVARCHAR(30)  = N'Planned',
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
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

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

    -- The row, its product still in the plan and visible to the actor, read under the lock.
    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(d.RowVer AS BIGINT)
         FROM app.ProductDescription AS d
         JOIN app.KeyDeliverable AS k ON k.KeyDeliverableId = d.KeyDeliverableId AND k.IsDeleted = 0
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

    EXEC internal.usp_ProductDescription_AssertFields
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @ProductDescriptionId = @ProductDescriptionId,
         @KeyDeliverableId = @KeyDeliverableId, @StageId = @StageId,
         @ProductType = @ProductType OUTPUT, @Status = @Status OUTPUT,
         @AcceptanceCriteria = @AcceptanceCriteria OUTPUT, @QualityMethod = @QualityMethod OUTPUT,
         @OwnerPersonId = @OwnerPersonId, @OwnerName = @OwnerName OUTPUT,
         @ApproverPersonId = @ApproverPersonId, @ApproverName = @ApproverName OUTPUT;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ProductDescriptionId, ProjectId, KeyDeliverableId, ProductType, StageId,
                OwnerPersonId, OwnerName, ApproverPersonId, ApproverName, QualityMethod,
                TargetDate, [Status]
         FROM app.ProductDescription WHERE ProductDescriptionId = @ProductDescriptionId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.ProductDescription SET
        KeyDeliverableId   = @KeyDeliverableId,
        ProductType        = @ProductType,
        StageId            = @StageId,
        OwnerPersonId      = @OwnerPersonId,
        OwnerName          = @OwnerName,
        ApproverPersonId   = @ApproverPersonId,
        ApproverName       = @ApproverName,
        QualityMethod      = @QualityMethod,
        TargetDate         = @TargetDate,
        [Status]           = @Status,
        AcceptanceCriteria = @AcceptanceCriteria,
        UpdatedAtUtc       = SYSUTCDATETIME(),
        UpdatedBy          = @ActorUserId
    WHERE ProductDescriptionId = @ProductDescriptionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This product description was changed by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.ProductDescription',
            CAST(@ProductDescriptionId AS NVARCHAR(64)), @Before,
            (SELECT ProductDescriptionId, ProjectId, KeyDeliverableId, ProductType, StageId,
                    OwnerPersonId, OwnerName, ApproverPersonId, ApproverName, QualityMethod,
                    TargetDate, [Status]
             FROM app.ProductDescription WHERE ProductDescriptionId = @ProductDescriptionId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT ProductDescriptionId, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.ProductDescription WHERE ProductDescriptionId = @ProductDescriptionId;
END;
GO
