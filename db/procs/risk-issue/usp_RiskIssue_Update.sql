-- usp_RiskIssue_Update — full-row update with rowversion concurrency (50002 CONFLICT) + in-transaction audit.
-- Project ownership check: @ActorUserId must reach the record's current project at Contributor
--   (FORBIDDEN_ROW 50003). Admin role bypass: an Admin actor skips the ProjectAssignee check.
-- ProjectId is immutable: the stored project is always kept; @ProjectId is accepted for the
--   action-layer form contract but ignored (prevents cross-project record relocation via a
--   forged payload — the rule usp_AssumptionConstraint_Update follows).
-- Dropdown values (ADR-0022): Category, Status, Priority, Impact and Probability must be live
--   options of their lists, or unchanged (VALIDATION 50004), and are stored as listed.
-- DueDate may not fall before DateIdentified (VALIDATION 50004), unless the pair is exactly what
--   is stored — so a record migrated with its dates inverted can still be edited.
-- Formal issue control (migration 118): IssueType and Severity follow the same list rule as the
--   five above, and AffectedDeliverableId must name a live deliverable of the record's own project.
--   The four decision fields are deliberately not written here (usp_RiskIssue_LinkDecision).
-- Entity app.RiskIssue (source: tblRisksIssuesTracker). Module: risks-issues (#14, ADR-0050).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_Update
    @RiskIssueId           INT,
    @ProjectId             INT,          -- accepted but ignored; ProjectId is immutable
    @Description           NVARCHAR(MAX)  = NULL,
    @Category              NVARCHAR(255)  = NULL,
    @DateIdentified        DATETIME2      = NULL,
    @Status                NVARCHAR(255)  = NULL,
    @Priority              NVARCHAR(255)  = NULL,
    @Impact                NVARCHAR(255)  = NULL,
    @Probability           NVARCHAR(255)  = NULL,
    @MitigationPlan        NVARCHAR(MAX)  = NULL,
    @Owner                 NVARCHAR(255)  = NULL,
    @DueDate               DATETIME2      = NULL,
    @VisibilityScope       VARCHAR(10)    = NULL,
    @IssueType             NVARCHAR(50)   = NULL,
    @RaisedBy              NVARCHAR(255)  = NULL,
    @ReportAuthor          NVARCHAR(255)  = NULL,
    @Severity              NVARCHAR(50)   = NULL,
    @ImpactAnalysis        NVARCHAR(MAX)  = NULL,
    @Recommendation        NVARCHAR(MAX)  = NULL,
    @AffectedDeliverableId INT            = NULL,
    @ClosureDate           DATE           = NULL,
    @FormalReportRequired  BIT            = 0,
    @RowVer                BIGINT,
    @ActorUserId           INT,
    @OwnerPersonId         INT            = NULL,
    @RaisedByPersonId      INT            = NULL,
    @ReportAuthorPersonId  INT            = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @VisibilityScope = NULLIF(LTRIM(RTRIM(@VisibilityScope)), '');
    IF @VisibilityScope IS NOT NULL AND @VisibilityScope NOT IN ('Internal', 'Shared')
        THROW 50004, N'VALIDATION:VisibilityScope must be Internal or Shared', 1;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT,
            @CurrentCategory NVARCHAR(255), @CurrentStatus NVARCHAR(255),
            @CurrentPriority NVARCHAR(255), @CurrentImpact NVARCHAR(255),
            @CurrentProbability NVARCHAR(255),
            @CurrentIssueType NVARCHAR(50), @CurrentSeverity NVARCHAR(50),
            @CurrentIdentified DATETIME2, @CurrentDue DATETIME2,
            @CurrentScope VARCHAR(10);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @RowProjectId = ProjectId,
           @CurrentCategory = [Category], @CurrentStatus = [Status],
           @CurrentPriority = [Priority], @CurrentImpact = [Impact],
           @CurrentProbability = [Probability],
           @CurrentIssueType = [IssueType], @CurrentSeverity = [Severity],
           @CurrentIdentified = [DateIdentified], @CurrentDue = [DueDate],
           @CurrentScope = VisibilityScope
    FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:RiskIssue not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @CurrentScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:RiskIssue not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'risks-issues:update', @AllowProjectless = 0;
    SET @ProjectId = @RowProjectId;

    DECLARE @NextScope VARCHAR(10) = COALESCE(@VisibilityScope, @CurrentScope);
    IF @NextScope = 'Internal'
       AND @ActorRole <> N'Admin'
       AND EXISTS (
           SELECT 1
           FROM app.ProjectAssignee pa
           WHERE pa.ProjectId = @RowProjectId
             AND pa.UserId = @ActorUserId
             AND pa.IsDeleted = 0
             AND pa.IsExternal = 1
       )
        THROW 50003, N'FORBIDDEN_ROW:External members cannot mark items internal', 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:RiskIssue was modified by someone else', 1;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.category', @Label = @Category OUTPUT,
         @CurrentLabel = @CurrentCategory;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.status', @Label = @Status OUTPUT,
         @CurrentLabel = @CurrentStatus;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.priority', @Label = @Priority OUTPUT,
         @CurrentLabel = @CurrentPriority;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.impact', @Label = @Impact OUTPUT,
         @CurrentLabel = @CurrentImpact;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.probability', @Label = @Probability OUTPUT,
         @CurrentLabel = @CurrentProbability;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.issue-type', @Label = @IssueType OUTPUT,
         @CurrentLabel = @CurrentIssueType;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.severity', @Label = @Severity OUTPUT,
         @CurrentLabel = @CurrentSeverity;

    IF @DueDate < @DateIdentified
       AND (@CurrentIdentified IS NULL OR @CurrentDue IS NULL
            OR CAST(@DateIdentified AS DATE) <> CAST(@CurrentIdentified AS DATE)
            OR CAST(@DueDate AS DATE) <> CAST(@CurrentDue AS DATE))
        THROW 50004, N'VALIDATION:DueDate cannot be before DateIdentified', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    -- The affected product must be a live deliverable of this same project, checked under the lock.
    IF @AffectedDeliverableId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                       WHERE KeyDeliverableId = @AffectedDeliverableId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Deliverable not found', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT RiskIssueId, [ProjectId], [Description], [Category], [DateIdentified], [Status], [Priority], [Impact], [Probability], [MitigationPlan], [Owner], [OwnerPersonId], [DueDate], VisibilityScope, [IssueType], [RaisedBy], [ReportAuthor], [Severity], [ImpactAnalysis], [Recommendation], [AffectedDeliverableId], [DecisionId], [DecisionSummary], [DecisionDate], [ApprovedBy], [ClosureDate], [FormalReportRequired]
         FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    DECLARE @OldOwnerPersonId INT, @OldOwner NVARCHAR(255),
            @OldRaisedByPersonId INT, @OldRaisedBy NVARCHAR(255),
            @OldReportAuthorPersonId INT, @OldReportAuthor NVARCHAR(255);
    SELECT @OldOwnerPersonId = OwnerPersonId, @OldOwner = [Owner],
           @OldRaisedByPersonId = RaisedByPersonId, @OldRaisedBy = [RaisedBy],
           @OldReportAuthorPersonId = ReportAuthorPersonId, @OldReportAuthor = [ReportAuthor]
    FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId;
    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @Owner OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldOwnerPersonId, @StoredText = @OldOwner;
    EXEC internal.usp_Person_AssertPick @PersonId = @RaisedByPersonId OUTPUT, @Text = @RaisedBy OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldRaisedByPersonId, @StoredText = @OldRaisedBy, @KeepText = 1;
    EXEC internal.usp_Person_AssertPick @PersonId = @ReportAuthorPersonId OUTPUT, @Text = @ReportAuthor OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldReportAuthorPersonId, @StoredText = @OldReportAuthor, @KeepText = 1;

    -- Atomic update: RowVer in the WHERE predicate eliminates the TOCTOU window.
    UPDATE app.RiskIssue SET
        -- ProjectId intentionally omitted — immutable after creation.
        [Description] = @Description,
        [Category] = @Category,
        [DateIdentified] = @DateIdentified,
        [Status] = @Status,
        [Priority] = @Priority,
        [Impact] = @Impact,
        [Probability] = @Probability,
        [MitigationPlan] = @MitigationPlan,
        [Owner] = @Owner,
        [OwnerPersonId] = @OwnerPersonId,
        [DueDate] = @DueDate,
        VisibilityScope = @NextScope,
        [IssueType] = @IssueType,
        [RaisedBy] = @RaisedBy,
        [ReportAuthor] = @ReportAuthor,
        RaisedByPersonId = @RaisedByPersonId,
        ReportAuthorPersonId = @ReportAuthorPersonId,
        [Severity] = @Severity,
        [ImpactAnalysis] = @ImpactAnalysis,
        [Recommendation] = @Recommendation,
        [AffectedDeliverableId] = @AffectedDeliverableId,
        [ClosureDate] = @ClosureDate,
        [FormalReportRequired] = @FormalReportRequired,
        -- The board's decision is never written here: usp_RiskIssue_LinkDecision records it, so
        -- editing an issue cannot silently restate what the board decided.
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE RiskIssueId = @RiskIssueId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:RiskIssue not found', 1;
        THROW 50002, N'CONFLICT:RiskIssue was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.RiskIssue', CAST(@RiskIssueId AS NVARCHAR(64)), @RowProjectId,
            COALESCE(LEFT(NULLIF(TRIM(@Description), N''), 255), LEFT(NULLIF(TRIM(@Category), N''), 255)), @Before,
            (SELECT RiskIssueId, [ProjectId], [Description], [Category], [DateIdentified], [Status], [Priority], [Impact], [Probability], [MitigationPlan], [Owner], [OwnerPersonId], [DueDate], VisibilityScope, [IssueType], [RaisedBy], [ReportAuthor], [Severity], [ImpactAnalysis], [Recommendation], [AffectedDeliverableId], [DecisionId], [DecisionSummary], [DecisionDate], [ApprovedBy], [ClosureDate], [FormalReportRequired]
             FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.RiskIssue', @EntityId = @RiskIssueId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'risk-issue', @EntityId = @RiskIssueId;

    COMMIT;

    SELECT RiskIssueId,
           [ProjectId],
           [Description],
           [Category],
           [DateIdentified],
           [Status],
           [Priority],
           [Impact],
           [Probability],
           [MitigationPlan],
           [Owner],
           [OwnerPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = RiskIssue.OwnerPersonId) AS OwnerPersonName,
           [DueDate],
           VisibilityScope,
           [IssueType],
           [RaisedBy],
           RaisedByPersonId,
           [ReportAuthor],
           ReportAuthorPersonId,
           [Severity],
           [ImpactAnalysis],
           [Recommendation],
           [AffectedDeliverableId],
           [DecisionId],
           [DecisionSummary],
           [DecisionDate],
           [ApprovedBy],
           ApprovedByPersonId,
           [ClosureDate],
           [FormalReportRequired],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.RiskIssue
    WHERE RiskIssueId = @RiskIssueId;
END;
GO
