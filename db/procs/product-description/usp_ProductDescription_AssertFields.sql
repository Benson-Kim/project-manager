-- usp_ProductDescription_AssertFields — checks what a product description says, inside
-- usp_ProductDescription_Create / _Update's transaction, after their access check and under their
-- lock on the project, so nothing it reads can change before the write (VALIDATION 50004):
--   @KeyDeliverableId: a live item of @ProjectId's work breakdown that the actor may see, with no
--     other live description (@ProductDescriptionId is the row being changed, NULL on create).
--   @StageId: a live stage of the same project, or NULL.
--   @ProductType and @Status: one of the values the table's CHECKs allow; blank takes the default.
--   @AcceptanceCriteria: required, at most 4000 characters. @QualityMethod: at most 150.
--   Owner and approver: a directory person or a typed name (internal.usp_Person_AssertPick);
--     a typed name is trimmed, blank is none, and at most 255 characters.
-- Refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_ProductDescription_AssertFields
    @ProjectId            INT,
    @ActorUserId          INT,
    @ProductDescriptionId INT = NULL,
    @KeyDeliverableId     INT,
    @StageId              INT,
    @ProductType          NVARCHAR(20)  OUTPUT,
    @Status               NVARCHAR(30)  OUTPUT,
    @AcceptanceCriteria   NVARCHAR(MAX) OUTPUT,
    @QualityMethod        NVARCHAR(MAX) OUTPUT,
    @OwnerPersonId        INT OUTPUT,
    @OwnerName            NVARCHAR(MAX) OUTPUT,
    @ApproverPersonId     INT OUTPUT,
    @ApproverName         NVARCHAR(MAX) OUTPUT
AS
BEGIN
    SET NOCOUNT ON;

    IF @@TRANCOUNT = 0
        THROW 50999, N'INTERNAL:usp_ProductDescription_AssertFields runs inside a transaction', 1;

    SET @ProductType = ISNULL(NULLIF(TRIM(@ProductType), N''), N'Specialist');
    IF @ProductType NOT IN (N'Specialist', N'Management', N'Quality')
        THROW 50004, N'VALIDATION:That is not a product type', 1;

    SET @Status = ISNULL(NULLIF(TRIM(@Status), N''), N'Planned');
    IF @Status NOT IN (N'Planned', N'In development', N'In quality review', N'Approved')
        THROW 50004, N'VALIDATION:That is not a product status', 1;

    SET @AcceptanceCriteria = NULLIF(TRIM(@AcceptanceCriteria), N'');
    IF @AcceptanceCriteria IS NULL
        THROW 50004, N'VALIDATION:A product description needs its acceptance criteria', 1;
    IF LEN(@AcceptanceCriteria) > 4000
        THROW 50004, N'VALIDATION:Acceptance criteria are at most 4000 characters', 1;

    SET @QualityMethod = NULLIF(TRIM(@QualityMethod), N'');
    IF LEN(@QualityMethod) > 150
        THROW 50004, N'VALIDATION:A quality method is at most 150 characters', 1;

    SET @OwnerName = NULLIF(TRIM(@OwnerName), N'');
    SET @ApproverName = NULLIF(TRIM(@ApproverName), N'');
    IF LEN(@OwnerName) > 255 OR LEN(@ApproverName) > 255
        THROW 50004, N'VALIDATION:A name is at most 255 characters', 1;
    DECLARE @OldOwnerPersonId INT, @OldOwnerName NVARCHAR(255),
            @OldApproverPersonId INT, @OldApproverName NVARCHAR(255);
    SELECT @OldOwnerPersonId = OwnerPersonId, @OldOwnerName = [OwnerName],
           @OldApproverPersonId = ApproverPersonId, @OldApproverName = [ApproverName]
    FROM app.ProductDescription WHERE ProductDescriptionId = @ProductDescriptionId;
    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @OwnerName OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldOwnerPersonId, @StoredText = @OldOwnerName;
    EXEC internal.usp_Person_AssertPick @PersonId = @ApproverPersonId OUTPUT, @Text = @ApproverName OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldApproverPersonId, @StoredText = @OldApproverName;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF NOT EXISTS (SELECT 1
                   FROM app.KeyDeliverable AS k
                   CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
                   WHERE k.KeyDeliverableId = @KeyDeliverableId
                     AND k.ProjectId = @ProjectId AND k.IsDeleted = 0 AND vis.CanSee = 1)
        THROW 50004, N'VALIDATION:That product was not found in this project', 1;

    IF EXISTS (SELECT 1 FROM app.ProductDescription
               WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0
                 AND (@ProductDescriptionId IS NULL OR ProductDescriptionId <> @ProductDescriptionId))
        THROW 50004, N'VALIDATION:That product already has a description', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;
END;
GO
