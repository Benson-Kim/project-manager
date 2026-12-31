-- usp_Project_Create — insert one app.Project row; audits in-transaction; returns the new row.
-- A non-Admin creator becomes the project's manager (title 'Project manager' — locked in the managed title list, ADR-0024 — access Manager,
--   ADR-0021) in the same transaction, so they can open what they just created.
-- Dropdown values (ADR-0022): ProjectStatus, ProjectPriority, ProjectPhase, RiskLevel, PoRequisitionStatus and RequisitionStatus must be live options of their lists (VALIDATION 50004),
--   and are stored as listed.
-- Business case and scope (client updates 2026-11-03): the narrative columns are stored as written.
--   @ObjectiveAlignment is a JSON array of 'project.objective-alignment' labels, replaced inside this
--   transaction by dbo.usp_Project_ReplaceObjectiveAlignment, which checks each one against the list.
-- Governance: @GovernanceMode defaults to app.GovernanceSettings' DefaultGovernanceMode; @ProjectCode
--   is trimmed, at most 32 letters, digits, dots, hyphens or underscores (VALIDATION 50004).
-- Schedule (migration 131): @ProgressRollupMode ('Duration' | 'Effort' | 'Budget' | 'Equal', NULL =
--   'Duration') and @WorkingDaysMode ('Calendar' | 'MonFri' | 'SunThu', NULL = 'Calendar'); the
--   workweek mask is the one the mode names (VALIDATION 50004 for any other value).
-- Entity app.Project (source: tblProjectFramework). Module: database-schema-and-procs (#3).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_Create
    @ProjectName NVARCHAR(255),
    @ProjectManager NVARCHAR(255) = NULL,
    @BusinessAnalyst NVARCHAR(255) = NULL,
    @ProjectDocs NVARCHAR(MAX) = NULL,
    @ProjectSponsor NVARCHAR(255) = NULL,
    @DateOfProject DATETIME2 = NULL,
    @ProblemStatement NVARCHAR(MAX) = NULL,
    @CurrentState NVARCHAR(MAX) = NULL,
    @FutureState NVARCHAR(MAX) = NULL,
    @UserImpact NVARCHAR(MAX) = NULL,
    @Mandate NVARCHAR(MAX) = NULL,
    @ProjectStatusCom NVARCHAR(MAX) = NULL,
    @ExistBusMod NVARCHAR(255) = NULL,
    @A1 BIT,
    @DA BIT,
    @DAS BIT,
    @DO BIT,
    @FinancingSource NVARCHAR(255) = NULL,
    @FinancingCost MONEY = NULL,
    @RecurrentCost MONEY = NULL,
    @PurchaseEquipment BIT,
    @EquipmentNotes NVARCHAR(MAX) = NULL,
    @StartDate DATETIME2 = NULL,
    @EndDate DATETIME2 = NULL,
    @SimilarProject BIT,
    @ProjectPriority NVARCHAR(50) = NULL,
    @EstimatedCompletionDate DATETIME2 = NULL,
    @ProjectStatus NVARCHAR(50) = NULL,
    @ProjectPhase NVARCHAR(50) = NULL,
    @RiskLevel NVARCHAR(50) = NULL,
    @PoRequisitionStatus NVARCHAR(50) = NULL,
    @RequisitionStatus NVARCHAR(50) = NULL,
    @DoNothing NVARCHAR(MAX) = NULL,
    @AlternativeSolutions NVARCHAR(MAX) = NULL,
    @ExpectedBenefits NVARCHAR(MAX) = NULL,
    @SuccessMetrics NVARCHAR(MAX) = NULL,
    @EstimatedRoi NVARCHAR(255) = NULL,
    @ProjectScope NVARCHAR(MAX) = NULL,
    @KeyDependencies NVARCHAR(MAX) = NULL,
    @ObjectiveAlignment NVARCHAR(MAX) = NULL,
    -- Governance (migration 116): NULL takes the workspace default, so a project starts in the
    -- mode the Admin chose without every caller having to know what that is.
    @ProjectCode NVARCHAR(64) = NULL,
    @GovernanceMode NVARCHAR(20) = NULL,
    @TailoringNotes NVARCHAR(MAX) = NULL,
    @ProgressRollupMode VARCHAR(12) = NULL,
    @WorkingDaysMode VARCHAR(12) = NULL,
    @ActorUserId INT,
    @ProjectManagerPersonId INT = NULL,
    @BusinessAnalystPersonId INT = NULL,
    @ProjectSponsorPersonId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @ProjectName IS NULL OR LTRIM(RTRIM(@ProjectName)) = N''
        THROW 50004, N'VALIDATION:ProjectName is required', 1;

    -- The actor's role is read from auth.User, never trusted from the caller.
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.status', @Label = @ProjectStatus OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.priority', @Label = @ProjectPriority OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.phase', @Label = @ProjectPhase OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.risk-level', @Label = @RiskLevel OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.po-requisition-status', @Label = @PoRequisitionStatus OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.requisition-status', @Label = @RequisitionStatus OUTPUT;

    IF @EndDate < @StartDate OR @EstimatedCompletionDate < @StartDate
        THROW 50004, N'VALIDATION:EndDate and EstimatedCompletionDate cannot be before StartDate', 1;

    SET @ProjectCode = NULLIF(LTRIM(RTRIM(@ProjectCode)), N'');
    IF LEN(@ProjectCode) > 32
       OR PATINDEX(N'%[^-A-Za-z0-9._]%', @ProjectCode COLLATE Latin1_General_BIN2) > 0
        THROW 50004, N'VALIDATION:ProjectCode must be up to 32 letters, digits, dots, hyphens or underscores', 1;

    SET @GovernanceMode = NULLIF(LTRIM(RTRIM(@GovernanceMode)), N'');
    IF @GovernanceMode IS NULL
        SELECT @GovernanceMode = DefaultGovernanceMode FROM app.GovernanceSettings WHERE SettingsId = 1;
    SET @GovernanceMode = ISNULL(@GovernanceMode, N'Standard');
    IF @GovernanceMode NOT IN (N'Standard', N'PRINCE2')
        THROW 50004, N'VALIDATION:GovernanceMode must be Standard or PRINCE2', 1;

    SET @ProgressRollupMode = ISNULL(NULLIF(LTRIM(RTRIM(@ProgressRollupMode)), ''), 'Duration');
    IF @ProgressRollupMode NOT IN ('Duration', 'Effort', 'Budget', 'Equal')
        THROW 50004, N'VALIDATION:ProgressRollupMode must be Duration, Effort, Budget or Equal', 1;
    SET @WorkingDaysMode = ISNULL(NULLIF(LTRIM(RTRIM(@WorkingDaysMode)), ''), 'Calendar');
    IF @WorkingDaysMode NOT IN ('Calendar', 'MonFri', 'SunThu')
        THROW 50004, N'VALIDATION:WorkingDaysMode must be Calendar, MonFri or SunThu', 1;
    DECLARE @WorkweekMask TINYINT = CASE @WorkingDaysMode WHEN 'SunThu' THEN 31 ELSE 62 END;

    BEGIN TRAN;

    EXEC internal.usp_Project_AssertCreateRoom @ActorUserId = @ActorUserId;

    EXEC internal.usp_Person_AssertPick @PersonId = @ProjectManagerPersonId OUTPUT, @Text = @ProjectManager OUTPUT,
         @ActorUserId = @ActorUserId;
    EXEC internal.usp_Person_AssertPick @PersonId = @BusinessAnalystPersonId OUTPUT, @Text = @BusinessAnalyst OUTPUT,
         @ActorUserId = @ActorUserId;
    EXEC internal.usp_Person_AssertPick @PersonId = @ProjectSponsorPersonId OUTPUT, @Text = @ProjectSponsor OUTPUT,
         @ActorUserId = @ActorUserId;

    INSERT INTO app.Project ([ProjectName], [ProjectManager], [BusinessAnalyst], [ProjectDocs], [ProjectSponsor], [ProjectManagerPersonId], [BusinessAnalystPersonId], [ProjectSponsorPersonId], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState], [UserImpact], [Mandate], [ProjectStatusCom], [ExistBusMod], [A1], [DA], [DAS], [DO], [FinancingSource], [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate], [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [ProjectStatus], [ProjectPhase], [RiskLevel], [PoRequisitionStatus], [RequisitionStatus], [DoNothing], [AlternativeSolutions], [ExpectedBenefits], [SuccessMetrics], [EstimatedRoi], [ProjectScope], [KeyDependencies], ProjectCode, GovernanceMode, TailoringNotes, ProgressRollupMode, WorkingDaysMode, WorkweekMask, CreatedBy)
    VALUES (@ProjectName, @ProjectManager, @BusinessAnalyst, @ProjectDocs, @ProjectSponsor, @ProjectManagerPersonId, @BusinessAnalystPersonId, @ProjectSponsorPersonId, @DateOfProject, @ProblemStatement, @CurrentState, @FutureState, @UserImpact, @Mandate, @ProjectStatusCom, @ExistBusMod, @A1, @DA, @DAS, @DO, @FinancingSource, @FinancingCost, @RecurrentCost, @PurchaseEquipment, @EquipmentNotes, @StartDate, @EndDate, @SimilarProject, @ProjectPriority, @EstimatedCompletionDate, @ProjectStatus, @ProjectPhase, @RiskLevel, @PoRequisitionStatus, @RequisitionStatus, @DoNothing, @AlternativeSolutions, @ExpectedBenefits, @SuccessMetrics, @EstimatedRoi, @ProjectScope, @KeyDependencies, @ProjectCode, @GovernanceMode, @TailoringNotes, @ProgressRollupMode, @WorkingDaysMode, @WorkweekMask, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @Id, N'Create', N'app.Project', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@ProjectName)), 255), N''),
            (SELECT ProjectId, [ProjectName], [ProjectManager], [BusinessAnalyst], [ProjectDocs], [ProjectSponsor], [ProjectManagerPersonId], [BusinessAnalystPersonId], [ProjectSponsorPersonId], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState], [UserImpact], [Mandate], [ProjectStatusCom], [ExistBusMod], [A1], [DA], [DAS], [DO], [FinancingSource], [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate], [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [ProjectStatus], [ProjectPhase], [RiskLevel], [PoRequisitionStatus], [RequisitionStatus], [DoNothing], [AlternativeSolutions], [ExpectedBenefits], [SuccessMetrics], [EstimatedRoi], [ProjectScope], [KeyDependencies], ProjectCode, GovernanceMode, TailoringNotes, ProgressRollupMode, WorkingDaysMode, WorkweekMask
             FROM app.Project WHERE ProjectId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    IF @ObjectiveAlignment IS NOT NULL
        EXEC internal.usp_Project_ReplaceObjectiveAlignment
             @ProjectId = @Id, @Labels = @ObjectiveAlignment, @ActorUserId = @ActorUserId;

    EXEC internal.usp_Project_AddCreator @ProjectId = @Id, @ActorUserId = @ActorUserId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'project', @EntityId = @Id;

    COMMIT;

    SELECT ProjectId,
           [ProjectName],
           [ProjectManager],
           [ProjectManagerPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = Project.ProjectManagerPersonId) AS ProjectManagerPersonName,
           [BusinessAnalyst],
           [BusinessAnalystPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = Project.BusinessAnalystPersonId) AS BusinessAnalystPersonName,
           [ProjectDocs],
           [ProjectSponsor],
           [ProjectSponsorPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = Project.ProjectSponsorPersonId) AS ProjectSponsorPersonName,
           [DateOfProject],
           [ProblemStatement],
           [CurrentState],
           [FutureState],
           [UserImpact],
           [Mandate],
           [ProjectStatusCom],
           [ExistBusMod],
           [A1],
           [DA],
           [DAS],
           [DO],
           [FinancingSource],
           [FinancingCost],
           [RecurrentCost],
           [PurchaseEquipment],
           [EquipmentNotes],
           [StartDate],
           [EndDate],
           [SimilarProject],
           [ProjectPriority],
           [EstimatedCompletionDate],
           [ProjectStatus],
           [ProjectPhase],
           [RiskLevel],
           [PoRequisitionStatus],
           [RequisitionStatus],
           [DoNothing],
           [AlternativeSolutions],
           [ExpectedBenefits],
           [SuccessMetrics],
           [EstimatedRoi],
           [ProjectScope],
           [KeyDependencies],
           ProjectCode,
           GovernanceMode,
           TailoringNotes,
           ProgressRollupMode,
           WorkingDaysMode,
           WorkweekMask,
           ObjectiveAlignment = (SELECT a.Label AS label
                                 FROM app.ProjectObjectiveAlignment AS a
                                 WHERE a.ProjectId = @Id
                                 ORDER BY a.Label
                                 FOR JSON PATH),
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Project
    WHERE ProjectId = @Id;
END;
GO
