-- usp_ProjectBenefit_Create — insert one app.ProjectBenefit and return the new row.
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager (FORBIDDEN_ROW 50003),
--   because a benefit is part of the business case the board owns.
-- Every id the caller supplies is checked against @ProjectId under the project lock, so a benefit
--   can never quote an objective or a stakeholder from another project.
-- Entity app.ProjectBenefit (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBenefit_Create
    @ProjectId          INT,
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

    IF NULLIF(TRIM(@Title), N'') IS NULL
        THROW 50004, N'VALIDATION:A benefit needs a title', 1;

    SET @Category = ISNULL(NULLIF(TRIM(@Category), N''), N'Other');
    IF @Category NOT IN (N'Financial', N'Operational', N'Strategic', N'Compliance', N'Social', N'Other')
        THROW 50004, N'VALIDATION:That is not a benefit category', 1;

    SET @Status = ISNULL(NULLIF(TRIM(@Status), N''), N'Planned');
    IF @Status NOT IN (N'Planned', N'In Progress', N'Realized', N'Partially Realized', N'Not Realized')
        THROW 50004, N'VALIDATION:That is not a benefit status', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF @ObjectiveId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Objective
                       WHERE ObjectiveId = @ObjectiveId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That objective was not found in this project', 1;

    IF @OwnerStakeholderId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Stakeholder
                       WHERE StakeholderId = @OwnerStakeholderId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That owner was not found in this project', 1;

    INSERT INTO app.ProjectBenefit
        ([ProjectId], ObjectiveId, Title, Category, OwnerStakeholderId, BaselineValue, TargetValue,
         AchievedToDate, ResidualExpected, NetBenefitNotes, MeasurementMethod, NextReviewDate,
         [Status], ExportUid, CreatedAtUtc, CreatedBy)
    VALUES
        (@ProjectId, @ObjectiveId, TRIM(@Title), @Category, @OwnerStakeholderId, @BaselineValue,
         @TargetValue, @AchievedToDate, @ResidualExpected, @NetBenefitNotes, @MeasurementMethod,
         @NextReviewDate, @Status, ISNULL(@ExportUid, NEWID()), @Now, @ActorUserId);

    DECLARE @BenefitId INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.ProjectBenefit',
            CAST(@BenefitId AS NVARCHAR(64)),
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
