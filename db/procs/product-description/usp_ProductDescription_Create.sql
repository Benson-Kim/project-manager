-- usp_ProductDescription_Create — describe one product of the plan and return the new row (ADR-0094).
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager with governance:create
--   (FORBIDDEN_ROW 50003), as for the quality register.
-- Every id the caller supplies is checked against @ProjectId under the project lock
--   (internal.usp_ProductDescription_AssertFields), so a description can never point at a product,
--   stage or person it may not.
-- Entity app.ProductDescription (migration 147). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProductDescription_Create
    @ProjectId          INT,
    @KeyDeliverableId   INT,
    @AcceptanceCriteria NVARCHAR(MAX),
    @ProductType        NVARCHAR(20)  = N'Specialist',
    @StageId            INT           = NULL,
    @OwnerPersonId      INT           = NULL,
    @OwnerName          NVARCHAR(MAX) = NULL,
    @ApproverPersonId   INT           = NULL,
    @ApproverName       NVARCHAR(MAX) = NULL,
    @QualityMethod      NVARCHAR(MAX) = NULL,
    @TargetDate         DATE          = NULL,
    @Status             NVARCHAR(30)  = N'Planned',
    -- The key a transfer file gave the row; NULL takes a fresh one. It is written here only.
    @ExportUid          UNIQUEIDENTIFIER = NULL,
    @ActorUserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:create', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Project not found', 1;
    END

    EXEC internal.usp_ProductDescription_AssertFields
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @ProductDescriptionId = NULL,
         @KeyDeliverableId = @KeyDeliverableId, @StageId = @StageId,
         @ProductType = @ProductType OUTPUT, @Status = @Status OUTPUT,
         @AcceptanceCriteria = @AcceptanceCriteria OUTPUT, @QualityMethod = @QualityMethod OUTPUT,
         @OwnerPersonId = @OwnerPersonId, @OwnerName = @OwnerName OUTPUT,
         @ApproverPersonId = @ApproverPersonId, @ApproverName = @ApproverName OUTPUT;

    INSERT INTO app.ProductDescription
        (ProjectId, KeyDeliverableId, ProductType, StageId, OwnerPersonId, OwnerName,
         ApproverPersonId, ApproverName, QualityMethod, TargetDate, [Status], AcceptanceCriteria,
         ExportUid, CreatedBy)
    VALUES
        (@ProjectId, @KeyDeliverableId, @ProductType, @StageId, @OwnerPersonId, @OwnerName,
         @ApproverPersonId, @ApproverName, @QualityMethod, @TargetDate, @Status, @AcceptanceCriteria,
         ISNULL(@ExportUid, NEWID()), @ActorUserId);

    DECLARE @ProductDescriptionId INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.ProductDescription',
            CAST(@ProductDescriptionId AS NVARCHAR(64)),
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
