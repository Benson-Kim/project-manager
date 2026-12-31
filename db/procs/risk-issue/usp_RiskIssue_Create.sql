-- usp_RiskIssue_Create — insert one app.RiskIssue row; audits in-transaction; returns the new row.
-- Project ownership check: @ActorUserId must reach the target project at Contributor (FORBIDDEN_ROW 50003).
-- Admin role bypass: an Admin actor (role read from auth.User) skips the ProjectAssignee check.
-- Dropdown values (ADR-0022): Category, Status, Priority, Impact and Probability must be live
--   options of their lists (VALIDATION 50004), and are stored as listed.
-- DueDate may not fall before DateIdentified (VALIDATION 50004) — the same rule the form applies.
-- Formal issue control (migration 118): IssueType and Severity are managed lists like the five
--   above; AffectedDeliverableId must name a live deliverable of the same project, checked under
--   the project lock. The board's decision is never taken here — usp_RiskIssue_LinkDecision
--   records it — so a record is created without one.
-- Entity app.RiskIssue (source: tblRisksIssuesTracker). Module: risks-issues (#14, ADR-0050).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_Create
    @ProjectId      INT,
    @Description    NVARCHAR(MAX)  = NULL,
    @Category       NVARCHAR(255)  = NULL,
    @DateIdentified DATETIME2      = NULL,
    @Status         NVARCHAR(255)  = NULL,
    @Priority       NVARCHAR(255)  = NULL,
    @Impact         NVARCHAR(255)  = NULL,
    @Probability    NVARCHAR(255)  = NULL,
    @MitigationPlan NVARCHAR(MAX)  = NULL,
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
    @ActorUserId           INT,
    @OwnerPersonId         INT            = NULL,
    @RaisedByPersonId      INT            = NULL,
    @ReportAuthorPersonId  INT            = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @ProjectId IS NULL
        THROW 50004, N'VALIDATION:ProjectId is required', 1;

    SET @VisibilityScope = COALESCE(NULLIF(LTRIM(RTRIM(@VisibilityScope)), ''), 'Shared');
    IF @VisibilityScope NOT IN ('Internal', 'Shared')
        THROW 50004, N'VALIDATION:VisibilityScope must be Internal or Shared', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'risks-issues:create', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @VisibilityScope = 'Internal'
       AND @ActorRole <> N'Admin'
       AND EXISTS (
           SELECT 1
           FROM app.ProjectAssignee pa
           WHERE pa.ProjectId = @ProjectId
             AND pa.UserId = @ActorUserId
             AND pa.IsDeleted = 0
             AND pa.IsExternal = 1
       )
        THROW 50003, N'FORBIDDEN_ROW:External members cannot mark items internal', 1;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.category', @Label = @Category OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.status', @Label = @Status OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.priority', @Label = @Priority OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.impact', @Label = @Impact OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.probability', @Label = @Probability OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.issue-type', @Label = @IssueType OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'risk-issue.severity', @Label = @Severity OUTPUT;

    IF @DueDate < @DateIdentified
        THROW 50004, N'VALIDATION:DueDate cannot be before DateIdentified', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    -- Both links must be live rows of this same project, checked under the lock.
    IF @AffectedDeliverableId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                       WHERE KeyDeliverableId = @AffectedDeliverableId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Deliverable not found', 1;

    EXEC internal.usp_Person_AssertPick @PersonId = @OwnerPersonId OUTPUT, @Text = @Owner OUTPUT,
         @ActorUserId = @ActorUserId;
    EXEC internal.usp_Person_AssertPick @PersonId = @RaisedByPersonId OUTPUT, @Text = @RaisedBy OUTPUT,
         @ActorUserId = @ActorUserId, @KeepText = 1;
    EXEC internal.usp_Person_AssertPick @PersonId = @ReportAuthorPersonId OUTPUT, @Text = @ReportAuthor OUTPUT,
         @ActorUserId = @ActorUserId, @KeepText = 1;

    INSERT INTO app.RiskIssue ([ProjectId], [Description], [Category], [DateIdentified], [Status], [Priority], [Impact], [Probability], [MitigationPlan], [Owner], [OwnerPersonId], [DueDate], VisibilityScope, [IssueType], [RaisedBy], [ReportAuthor], [Severity], [ImpactAnalysis], [Recommendation], [AffectedDeliverableId], [ClosureDate], [FormalReportRequired], CreatedBy, RaisedByPersonId, ReportAuthorPersonId)
    VALUES (@ProjectId, @Description, @Category, @DateIdentified, @Status, @Priority, @Impact, @Probability, @MitigationPlan, @Owner, @OwnerPersonId, @DueDate, @VisibilityScope, @IssueType, @RaisedBy, @ReportAuthor, @Severity, @ImpactAnalysis, @Recommendation, @AffectedDeliverableId, @ClosureDate, @FormalReportRequired, @ActorUserId, @RaisedByPersonId, @ReportAuthorPersonId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.RiskIssue', CAST(@Id AS NVARCHAR(64)), @ProjectId,
            COALESCE(LEFT(NULLIF(TRIM(@Description), N''), 255), LEFT(NULLIF(TRIM(@Category), N''), 255)),
            (SELECT RiskIssueId, [ProjectId], [Description], [Category], [DateIdentified], [Status], [Priority], [Impact], [Probability], [MitigationPlan], [Owner], [OwnerPersonId], [DueDate], VisibilityScope, [IssueType], [RaisedBy], [ReportAuthor], [Severity], [ImpactAnalysis], [Recommendation], [AffectedDeliverableId], [DecisionId], [DecisionSummary], [DecisionDate], [ApprovedBy], [ClosureDate], [FormalReportRequired]
             FROM app.RiskIssue WHERE RiskIssueId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.RiskIssue', @EntityId = @Id;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'risk-issue', @EntityId = @Id;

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
    WHERE RiskIssueId = @Id;
END;
GO
