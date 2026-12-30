-- usp_Project_Update — full-row update with rowversion concurrency (50002 CONFLICT) + in-transaction audit.
-- Row-level access: the actor needs Manager on the project (dbo.usp_Project_AssertAccess,
--   ADR-0021; FORBIDDEN_ROW 50003).
-- Dropdown values (ADR-0022): ProjectStatus, ProjectPriority, ProjectPhase, RiskLevel, PoRequisitionStatus and RequisitionStatus must be live options of their lists, or unchanged (VALIDATION 50004),
--   and are stored as listed.
-- Business case and scope (client updates 2026-11-03): the narrative columns are stored as written.
--   @ObjectiveAlignment is a JSON array of 'project.objective-alignment' labels, replaced inside this
--   transaction by dbo.usp_Project_ReplaceObjectiveAlignment, which checks each one against the list.
--   @ObjectiveAlignmentSet tells an edit of the set apart from a write that never showed the field:
--   the datasheet saves whole rows, and a cell edit must not clear a project's objectives. With the
--   flag set the array is required; without it the set is left exactly as it is.
-- Entity app.Project (source: tblProjectFramework). Module: database-schema-and-procs (#3).
-- Governance: the mode is never set here (dbo.usp_Project_SetGovernanceMode does that).
--   @ProjectCode and @TailoringNotes are written only with @GovernanceFieldsSet = 1, so forms that
--   never show them cannot clear them; a code is at most 32 letters, digits, dots, hyphens or
--   underscores (VALIDATION 50004).
-- Schedule (migration 131): @ProgressRollupMode and @WorkingDaysMode NULL keep the stored value; any
--   other value outside their lists is VALIDATION. MonFri and SunThu store the mask they name;
--   Calendar keeps the stored mask, which it does not read. A change of roll-up rolls every parent's
--   progress up again; a change of working days also reschedules the links in working days
--   (internal.usp_KeyDeliverable_CascadeDependencies), inside this transaction, whose update of the
--   project row holds it as the deliverable writes' project lock does.
-- Dates in order (VALIDATION 50004) only when one of the pair changes: a record saved with them
--   inverted before the rule existed can still be edited without rewriting its history.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_Update
    @ProjectId INT,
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
    @ObjectiveAlignmentSet BIT = 0,
    -- Governance (migration 116). The mode itself is never set here: it goes through
    -- dbo.usp_Project_SetGovernanceMode. These two ride the set flag so a caller that does not
    -- carry them — the datasheet saving one cell of a row — leaves them exactly as they were.
    @ProjectCode NVARCHAR(64) = NULL,
    @TailoringNotes NVARCHAR(MAX) = NULL,
    @GovernanceFieldsSet BIT = 0,
    -- Left NULL, each keeps the project's stored setting.
    @ProgressRollupMode VARCHAR(12) = NULL,
    @WorkingDaysMode VARCHAR(12) = NULL,
    @RowVer BIGINT,
    @ActorUserId INT,
    @ProjectManagerPersonId INT = NULL,
    @BusinessAnalystPersonId INT = NULL,
    @ProjectSponsorPersonId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CurrentVer BIGINT, @CurrentStatus NVARCHAR(50), @CurrentPriority NVARCHAR(50),
            @CurrentPhase NVARCHAR(50), @CurrentRiskLevel NVARCHAR(50),
            @CurrentPoRequisitionStatus NVARCHAR(50), @CurrentRequisitionStatus NVARCHAR(50),
            @CurrentStart DATETIME2, @CurrentEnd DATETIME2, @CurrentEstimated DATETIME2,
            @CurrentCode NVARCHAR(32), @CurrentTailoring NVARCHAR(MAX),
            @CurrentRollup VARCHAR(12), @CurrentDaysMode VARCHAR(12), @CurrentMask TINYINT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @CurrentStatus = ProjectStatus,
           @CurrentPriority = ProjectPriority, @CurrentPhase = ProjectPhase, @CurrentRiskLevel = RiskLevel,
           @CurrentPoRequisitionStatus = PoRequisitionStatus, @CurrentRequisitionStatus = RequisitionStatus,
           @CurrentStart = StartDate, @CurrentEnd = EndDate, @CurrentEstimated = EstimatedCompletionDate,
           @CurrentCode = ProjectCode, @CurrentTailoring = TailoringNotes,
           @CurrentRollup = ProgressRollupMode, @CurrentDaysMode = WorkingDaysMode, @CurrentMask = WorkweekMask
    FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.status', @Label = @ProjectStatus OUTPUT,
         @CurrentLabel = @CurrentStatus;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.priority', @Label = @ProjectPriority OUTPUT,
         @CurrentLabel = @CurrentPriority;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.phase', @Label = @ProjectPhase OUTPUT,
         @CurrentLabel = @CurrentPhase;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.risk-level', @Label = @RiskLevel OUTPUT,
         @CurrentLabel = @CurrentRiskLevel;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.po-requisition-status', @Label = @PoRequisitionStatus OUTPUT,
         @CurrentLabel = @CurrentPoRequisitionStatus;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'project.requisition-status', @Label = @RequisitionStatus OUTPUT,
         @CurrentLabel = @CurrentRequisitionStatus;

    IF (@EndDate < @StartDate
        AND (@CurrentStart IS NULL OR @CurrentEnd IS NULL
             OR CAST(@StartDate AS DATE) <> CAST(@CurrentStart AS DATE)
             OR CAST(@EndDate AS DATE) <> CAST(@CurrentEnd AS DATE)))
       OR (@EstimatedCompletionDate < @StartDate
        AND (@CurrentStart IS NULL OR @CurrentEstimated IS NULL
             OR CAST(@StartDate AS DATE) <> CAST(@CurrentStart AS DATE)
             OR CAST(@EstimatedCompletionDate AS DATE) <> CAST(@CurrentEstimated AS DATE)))
        THROW 50004, N'VALIDATION:EndDate and EstimatedCompletionDate cannot be before StartDate', 1;

    IF @GovernanceFieldsSet = 1
    BEGIN
        SET @ProjectCode = NULLIF(LTRIM(RTRIM(@ProjectCode)), N'');
        IF LEN(@ProjectCode) > 32
           OR PATINDEX(N'%[^-A-Za-z0-9._]%', @ProjectCode COLLATE Latin1_General_BIN2) > 0
            THROW 50004, N'VALIDATION:ProjectCode must be up to 32 letters, digits, dots, hyphens or underscores', 1;
    END
    ELSE
        SELECT @ProjectCode = @CurrentCode, @TailoringNotes = @CurrentTailoring;

    SET @ProgressRollupMode = ISNULL(NULLIF(LTRIM(RTRIM(@ProgressRollupMode)), ''), @CurrentRollup);
    IF @ProgressRollupMode NOT IN ('Duration', 'Effort', 'Budget', 'Equal')
        THROW 50004, N'VALIDATION:ProgressRollupMode must be Duration, Effort, Budget or Equal', 1;
    SET @WorkingDaysMode = ISNULL(NULLIF(LTRIM(RTRIM(@WorkingDaysMode)), ''), @CurrentDaysMode);
    IF @WorkingDaysMode NOT IN ('Calendar', 'MonFri', 'SunThu')
        THROW 50004, N'VALIDATION:WorkingDaysMode must be Calendar, MonFri or SunThu', 1;
    DECLARE @WorkweekMask TINYINT =
        CASE @WorkingDaysMode WHEN 'MonFri' THEN 62 WHEN 'SunThu' THEN 31 ELSE @CurrentMask END;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ProjectId, [ProjectName], [ProjectManager], [BusinessAnalyst], [ProjectDocs], [ProjectSponsor], [ProjectManagerPersonId], [BusinessAnalystPersonId], [ProjectSponsorPersonId], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState], [UserImpact], [Mandate], [ProjectStatusCom], [ExistBusMod], [A1], [DA], [DAS], [DO], [FinancingSource], [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate], [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [ProjectStatus], [ProjectPhase], [RiskLevel], [PoRequisitionStatus], [RequisitionStatus], [DoNothing], [AlternativeSolutions], [ExpectedBenefits], [SuccessMetrics], [EstimatedRoi], [ProjectScope], [KeyDependencies], ProjectCode, GovernanceMode, TailoringNotes, ProgressRollupMode, WorkingDaysMode, WorkweekMask
         FROM app.Project WHERE ProjectId = @ProjectId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    DECLARE @OldProjectManagerPersonId INT, @OldProjectManager NVARCHAR(255),
            @OldBusinessAnalystPersonId INT, @OldBusinessAnalyst NVARCHAR(255),
            @OldProjectSponsorPersonId INT, @OldProjectSponsor NVARCHAR(255);
    SELECT @OldProjectManagerPersonId = ProjectManagerPersonId, @OldProjectManager = [ProjectManager],
           @OldBusinessAnalystPersonId = BusinessAnalystPersonId, @OldBusinessAnalyst = [BusinessAnalyst],
           @OldProjectSponsorPersonId = ProjectSponsorPersonId, @OldProjectSponsor = [ProjectSponsor]
    FROM app.Project WHERE ProjectId = @ProjectId;
    EXEC internal.usp_Person_AssertPick @PersonId = @ProjectManagerPersonId OUTPUT, @Text = @ProjectManager OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldProjectManagerPersonId, @StoredText = @OldProjectManager;
    EXEC internal.usp_Person_AssertPick @PersonId = @BusinessAnalystPersonId OUTPUT, @Text = @BusinessAnalyst OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldBusinessAnalystPersonId, @StoredText = @OldBusinessAnalyst;
    EXEC internal.usp_Person_AssertPick @PersonId = @ProjectSponsorPersonId OUTPUT, @Text = @ProjectSponsor OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldProjectSponsorPersonId, @StoredText = @OldProjectSponsor;

    UPDATE app.Project SET
        [ProjectName] = @ProjectName,
        [ProjectManager] = @ProjectManager,
        [BusinessAnalyst] = @BusinessAnalyst,
        [ProjectDocs] = @ProjectDocs,
        [ProjectSponsor] = @ProjectSponsor,
        [ProjectManagerPersonId] = @ProjectManagerPersonId,
        [BusinessAnalystPersonId] = @BusinessAnalystPersonId,
        [ProjectSponsorPersonId] = @ProjectSponsorPersonId,
        [DateOfProject] = @DateOfProject,
        [ProblemStatement] = @ProblemStatement,
        [CurrentState] = @CurrentState,
        [FutureState] = @FutureState,
        [UserImpact] = @UserImpact,
        [Mandate] = @Mandate,
        [ProjectStatusCom] = @ProjectStatusCom,
        [ExistBusMod] = @ExistBusMod,
        [A1] = @A1,
        [DA] = @DA,
        [DAS] = @DAS,
        [DO] = @DO,
        [FinancingSource] = @FinancingSource,
        [FinancingCost] = @FinancingCost,
        [RecurrentCost] = @RecurrentCost,
        [PurchaseEquipment] = @PurchaseEquipment,
        [EquipmentNotes] = @EquipmentNotes,
        [StartDate] = @StartDate,
        [EndDate] = @EndDate,
        [SimilarProject] = @SimilarProject,
        [ProjectPriority] = @ProjectPriority,
        [EstimatedCompletionDate] = @EstimatedCompletionDate,
        [ProjectStatus] = @ProjectStatus,
        [ProjectPhase] = @ProjectPhase,
        [RiskLevel] = @RiskLevel,
        [PoRequisitionStatus] = @PoRequisitionStatus,
        [RequisitionStatus] = @RequisitionStatus,
        [DoNothing] = @DoNothing,
        [AlternativeSolutions] = @AlternativeSolutions,
        [ExpectedBenefits] = @ExpectedBenefits,
        [SuccessMetrics] = @SuccessMetrics,
        [EstimatedRoi] = @EstimatedRoi,
        [ProjectScope] = @ProjectScope,
        [KeyDependencies] = @KeyDependencies,
        ProjectCode = @ProjectCode,
        TailoringNotes = @TailoringNotes,
        ProgressRollupMode = @ProgressRollupMode,
        WorkingDaysMode = @WorkingDaysMode,
        WorkweekMask = @WorkweekMask,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Project not found', 1;
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;
    END

    IF @ObjectiveAlignmentSet = 1
        EXEC internal.usp_Project_ReplaceObjectiveAlignment
             @ProjectId = @ProjectId, @Labels = @ObjectiveAlignment, @ActorUserId = @ActorUserId;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.Project', CAST(@ProjectId AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@ProjectName)), 255), N''), @Before,
            (SELECT ProjectId, [ProjectName], [ProjectManager], [BusinessAnalyst], [ProjectDocs], [ProjectSponsor], [ProjectManagerPersonId], [BusinessAnalystPersonId], [ProjectSponsorPersonId], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState], [UserImpact], [Mandate], [ProjectStatusCom], [ExistBusMod], [A1], [DA], [DAS], [DO], [FinancingSource], [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate], [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [ProjectStatus], [ProjectPhase], [RiskLevel], [PoRequisitionStatus], [RequisitionStatus], [DoNothing], [AlternativeSolutions], [ExpectedBenefits], [SuccessMetrics], [EstimatedRoi], [ProjectScope], [KeyDependencies], ProjectCode, GovernanceMode, TailoringNotes, ProgressRollupMode, WorkingDaysMode, WorkweekMask
             FROM app.Project WHERE ProjectId = @ProjectId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    IF @WorkingDaysMode <> @CurrentDaysMode OR @WorkweekMask <> @CurrentMask
        EXEC internal.usp_KeyDeliverable_CascadeDependencies
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId;
    IF @ProgressRollupMode <> @CurrentRollup
       OR @WorkingDaysMode <> @CurrentDaysMode OR @WorkweekMask <> @CurrentMask
        EXEC internal.usp_KeyDeliverable_RollUp
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'project', @EntityId = @ProjectId;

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
                                 WHERE a.ProjectId = @ProjectId
                                 ORDER BY a.Label
                                 FOR JSON PATH),
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Project
    WHERE ProjectId = @ProjectId;
END;
GO
