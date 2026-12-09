-- usp_ProjectBenefit_Update — update one app.ProjectBenefit with rowversion concurrency.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.ProjectBenefit (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBenefit_Update
    @BenefitId          INT,
    @RowVer             BIGINT,
    @Title              NVARCHAR(255),
    @Category           NVARCHAR(50)  = N'Other',
    @ObjectiveId        INT           = NULL,
    @OwnerStakeholderId INT           = NULL,
    @BaselineValue      NVARCHAR(255) = NULL,
    @TargetValue        NVARCHAR(255) = NULL,
    @AchievedToDate     NVARCHAR(255) = NULL,
    @ResidualExpected   NVARCHAR(255) = NULL,
    @NetBenefitNotes    NVARCHAR(MAX) = NULL,
    @MeasurementMethod  NVARCHAR(MAX) = NULL,
    @NextReviewDate     DATE          = NULL,
    @Status             NVARCHAR(30)  = N'Planned',
    @ActorUserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.ProjectBenefit WHERE BenefitId = @BenefitId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Benefit not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF NULLIF(TRIM(@Title), N'') IS NULL
        THROW 50004, N'VALIDATION:A benefit needs a title', 1;

    SET @Category = ISNULL(NULLIF(TRIM(@Category), N''), N'Other');
    IF @Category NOT IN (N'Financial', N'Operational', N'Strategic', N'Compliance', N'Social', N'Other')
        THROW 50004, N'VALIDATION:That is not a benefit category', 1;

    SET @Status = ISNULL(NULLIF(TRIM(@Status), N''), N'Planned');
    IF @Status NOT IN (N'Planned', N'In Progress', N'Realized', N'Partially Realized', N'Not Realized')
        THROW 50004, N'VALIDATION:That is not a benefit status', 1;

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
        (SELECT CAST(RowVer AS BIGINT) FROM app.ProjectBenefit
         WHERE BenefitId = @BenefitId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Benefit not found', 1;
    END
    IF @CurrentVer <> @RowVer
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONFLICT:Benefit was modified by someone else', 1;
    END

    IF @ObjectiveId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Objective
                       WHERE ObjectiveId = @ObjectiveId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That objective was not found in this project', 1;

    IF @OwnerStakeholderId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Stakeholder
                       WHERE StakeholderId = @OwnerStakeholderId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That owner was not found in this project', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT BenefitId, [ProjectId], ObjectiveId, Title, Category, OwnerStakeholderId,
                TargetValue, AchievedToDate, NextReviewDate, [Status]
         FROM app.ProjectBenefit WHERE BenefitId = @BenefitId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.ProjectBenefit SET
        ObjectiveId        = @ObjectiveId,
        Title              = TRIM(@Title),
        Category           = @Category,
        OwnerStakeholderId = @OwnerStakeholderId,
        BaselineValue      = @BaselineValue,
        TargetValue        = @TargetValue,
        AchievedToDate     = @AchievedToDate,
        ResidualExpected   = @ResidualExpected,
        NetBenefitNotes    = @NetBenefitNotes,
        MeasurementMethod  = @MeasurementMethod,
        NextReviewDate     = @NextReviewDate,
        [Status]           = @Status,
        UpdatedAtUtc       = SYSUTCDATETIME(),
        UpdatedBy          = @ActorUserId
    WHERE BenefitId = @BenefitId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.ProjectBenefit
                       WHERE BenefitId = @BenefitId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Benefit not found', 1;
        THROW 50002, N'CONFLICT:Benefit was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.ProjectBenefit',
            CAST(@BenefitId AS NVARCHAR(64)), @Before,
            (SELECT BenefitId, [ProjectId], ObjectiveId, Title, Category, OwnerStakeholderId,
                    TargetValue, AchievedToDate, NextReviewDate, [Status]
             FROM app.ProjectBenefit WHERE BenefitId = @BenefitId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT b.BenefitId,
           b.[ProjectId],
           b.ObjectiveId,
           o.[ObjectiveText],
           b.Title,
           b.Category,
           b.OwnerStakeholderId,
           LTRIM(RTRIM(ISNULL(ow.FirstName, N'') + N' ' + ISNULL(ow.LastName, N''))) AS OwnerName,
           b.BaselineValue,
           b.TargetValue,
           b.AchievedToDate,
           b.ResidualExpected,
           b.NetBenefitNotes,
           b.MeasurementMethod,
           b.NextReviewDate,
           b.[Status],
           b.CreatedAtUtc,
           b.UpdatedAtUtc,
           CAST(b.RowVer AS BIGINT) AS RowVer
    FROM app.ProjectBenefit AS b
    LEFT JOIN app.Objective o ON o.ObjectiveId = b.ObjectiveId AND o.IsDeleted = 0
    LEFT JOIN app.Stakeholder ow ON ow.StakeholderId = b.OwnerStakeholderId AND ow.IsDeleted = 0
    WHERE b.BenefitId = @BenefitId;
END;
GO
