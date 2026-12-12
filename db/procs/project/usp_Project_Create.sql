-- usp_Project_Create — insert one app.Project row; audits in-transaction; returns the new row.
-- A non-Admin creator becomes the project's manager (title 'Project manager' — locked in the managed title list, ADR-0024 — access Manager,
--   ADR-0021) in the same transaction, so they can open what they just created.
-- Dropdown values (ADR-0022): ProjectStatus, ProjectPriority, ProjectPhase, RiskLevel, PoRequisitionStatus and RequisitionStatus must be live options of their lists (VALIDATION 50004),
--   and are stored as listed.
-- Business case and scope (client updates 2026-11-03): the narrative columns are stored as written.
--   @ObjectiveAlignment is a JSON array of 'project.objective-alignment' labels, replaced inside this
--   transaction by dbo.usp_Project_ReplaceObjectiveAlignment, which checks each one against the list.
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
    @GovernanceMode NVARCHAR(20) = NULL,
    @ProjectCode NVARCHAR(32) = NULL,
    @TailoringNotes NVARCHAR(MAX) = NULL,
    @ActorUserId INT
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

    IF @GovernanceMode IS NULL
        SELECT @GovernanceMode = DefaultGovernanceMode FROM app.GovernanceSettings WHERE SettingsId = 1;
    SET @GovernanceMode = ISNULL(@GovernanceMode, N'Standard');
    IF @GovernanceMode NOT IN (N'Standard', N'PRINCE2')
        THROW 50004, N'VALIDATION:Pick a governance mode', 1;
    SET @ProjectCode = NULLIF(LTRIM(RTRIM(ISNULL(@ProjectCode, N''))), N'');

    BEGIN TRAN;

    IF @ActorRole <> N'Admin'
    BEGIN
        DECLARE @CreateBucket NVARCHAR(64) = N'project-create:' + CAST(@ActorUserId AS NVARCHAR(12));
        DECLARE @CreateLock INT;
        EXEC @CreateLock = sp_getapplock @Resource = @CreateBucket, @LockMode = 'Exclusive',
                                         @LockOwner = 'Transaction', @LockTimeout = 15000;
        IF @CreateLock < 0
            THROW 50999, N'INTERNAL:Project creation lock is busy', 1;

        IF (SELECT COUNT(*) FROM app.Project WHERE CreatedBy = @ActorUserId AND IsDeleted = 0) >= 200
            THROW 50004, N'VALIDATION:Active project limit reached', 1;
    END;

    INSERT INTO app.Project ([ProjectName], [ProjectManager], [BusinessAnalyst], [ProjectDocs], [ProjectSponsor], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState], [UserImpact], [Mandate], [ProjectStatusCom], [ExistBusMod], [A1], [DA], [DAS], [DO], [FinancingSource], [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate], [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [ProjectStatus], [ProjectPhase], [RiskLevel], [PoRequisitionStatus], [RequisitionStatus], [DoNothing], [AlternativeSolutions], [ExpectedBenefits], [SuccessMetrics], [EstimatedRoi], [ProjectScope], [KeyDependencies], [GovernanceMode], [ProjectCode], [TailoringNotes], CreatedBy)
    VALUES (@ProjectName, @ProjectManager, @BusinessAnalyst, @ProjectDocs, @ProjectSponsor, @DateOfProject, @ProblemStatement, @CurrentState, @FutureState, @UserImpact, @Mandate, @ProjectStatusCom, @ExistBusMod, @A1, @DA, @DAS, @DO, @FinancingSource, @FinancingCost, @RecurrentCost, @PurchaseEquipment, @EquipmentNotes, @StartDate, @EndDate, @SimilarProject, @ProjectPriority, @EstimatedCompletionDate, @ProjectStatus, @ProjectPhase, @RiskLevel, @PoRequisitionStatus, @RequisitionStatus, @DoNothing, @AlternativeSolutions, @ExpectedBenefits, @SuccessMetrics, @EstimatedRoi, @ProjectScope, @KeyDependencies, @GovernanceMode, @ProjectCode, @TailoringNotes, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.Project', CAST(@Id AS NVARCHAR(64)),
            (SELECT ProjectId, [ProjectName], [ProjectManager], [BusinessAnalyst], [ProjectDocs], [ProjectSponsor], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState], [UserImpact], [Mandate], [ProjectStatusCom], [ExistBusMod], [A1], [DA], [DAS], [DO], [FinancingSource], [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate], [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [ProjectStatus], [ProjectPhase], [RiskLevel], [PoRequisitionStatus], [RequisitionStatus], [DoNothing], [AlternativeSolutions], [ExpectedBenefits], [SuccessMetrics], [EstimatedRoi], [ProjectScope], [KeyDependencies], [GovernanceMode], [ProjectCode], [TailoringNotes]
             FROM app.Project WHERE ProjectId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    IF @ObjectiveAlignment IS NOT NULL
        EXEC internal.usp_Project_ReplaceObjectiveAlignment
             @ProjectId = @Id, @Labels = @ObjectiveAlignment, @ActorUserId = @ActorUserId;

    IF @ActorRole <> N'Admin'
    BEGIN
        INSERT INTO app.ProjectAssignee ([ProjectId], [Role], [PersonName], [UserId], [AccessLevel], CreatedBy)
        SELECT @Id, N'Project manager', u.DisplayName, u.UserId, N'Manager', @ActorUserId
        FROM auth.[User] u WHERE u.UserId = @ActorUserId;
        DECLARE @AssigneeId INT = SCOPE_IDENTITY();

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
        VALUES (@ActorUserId, N'Create', N'app.ProjectAssignee', CAST(@AssigneeId AS NVARCHAR(64)),
                (SELECT ProjectAssigneeId, [ProjectId], [Role], [PersonName], [UserId], [AccessLevel]
                 FROM app.ProjectAssignee WHERE ProjectAssigneeId = @AssigneeId
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END;

    COMMIT;

    SELECT ProjectId,
           [ProjectName],
           [ProjectManager],
           [BusinessAnalyst],
           [ProjectDocs],
           [ProjectSponsor],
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
           [GovernanceMode],
           [ProjectCode],
           [TailoringNotes],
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
