-- usp_RiskIssue_LinkDecision — record the board's decision on one issue (migration 118).
-- Project ownership check: @ActorUserId must reach the record's project at Contributor
--   (FORBIDDEN_ROW 50003). Admin role bypass: an Admin actor skips the ProjectAssignee check.
-- Separate from usp_RiskIssue_Update on purpose: editing an issue never writes what the board
--   decided, and recording a decision never rewrites the issue's own description or analysis.
-- @DecisionId must name a live decision of the record's own project, checked under the project
--   lock (NOT_FOUND 50001). Passing NULL clears the link and the three fields that go with it,
--   which is how a decision recorded in error is undone.
-- Concurrency: RowVer is checked on the read and again in the UPDATE (CONFLICT 50002).
-- Entity app.RiskIssue (source: tblRisksIssuesTracker). Module: risks-issues (#14, ADR-0050).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_LinkDecision
    @RiskIssueId     INT,
    @DecisionId      INT            = NULL,
    @DecisionSummary NVARCHAR(MAX)  = NULL,
    @DecisionDate    DATE           = NULL,
    @ApprovedBy      NVARCHAR(255)  = NULL,
    @RowVer          BIGINT,
    @ActorUserId     INT,
    @ApprovedByPersonId INT         = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT, @CurrentScope VARCHAR(10);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @RowProjectId = ProjectId,
           @CurrentScope = VisibilityScope
    FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:RiskIssue not found', 1;

    -- A record the actor cannot see is reported as missing, as the update does.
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

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:RiskIssue was modified by someone else', 1;

    -- Nothing is recorded against no decision, so the three fields travel with the link.
    IF @DecisionId IS NULL
    BEGIN
        SET @DecisionSummary = NULL;
        SET @DecisionDate    = NULL;
        SET @ApprovedBy      = NULL;
    END

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF @DecisionId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Decision
                       WHERE DecisionId = @DecisionId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Decision not found', 1;

    DECLARE @OldApprovedByPersonId INT, @OldApprovedBy NVARCHAR(255);
    SELECT @OldApprovedByPersonId = ApprovedByPersonId, @OldApprovedBy = [ApprovedBy]
    FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId;
    IF @ApprovedBy IS NULL
        SET @ApprovedByPersonId = NULL;
    ELSE
        EXEC internal.usp_Person_AssertPick @PersonId = @ApprovedByPersonId OUTPUT, @Text = @ApprovedBy OUTPUT,
             @ActorUserId = @ActorUserId, @StoredPersonId = @OldApprovedByPersonId, @StoredText = @OldApprovedBy, @KeepText = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT RiskIssueId, [ProjectId], [DecisionId], [DecisionSummary], [DecisionDate], [ApprovedBy]
         FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    -- Atomic update: RowVer in the WHERE predicate eliminates the TOCTOU window.
    UPDATE app.RiskIssue SET
        [DecisionId]      = @DecisionId,
        [DecisionSummary] = @DecisionSummary,
        [DecisionDate]    = @DecisionDate,
        [ApprovedBy]      = @ApprovedBy,
        ApprovedByPersonId = @ApprovedByPersonId,
        UpdatedAtUtc      = SYSUTCDATETIME(),
        UpdatedBy         = @ActorUserId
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
            (SELECT COALESCE(LEFT(NULLIF(TRIM([Description]), N''), 255), LEFT(NULLIF(TRIM([Category]), N''), 255))
             FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId),
            @Before,
            (SELECT RiskIssueId, [ProjectId], [DecisionId], [DecisionSummary], [DecisionDate], [ApprovedBy]
             FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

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
           [ReportAuthor],
           [Severity],
           [ImpactAnalysis],
           [Recommendation],
           [AffectedDeliverableId],
           [DecisionId],
           [DecisionSummary],
           [DecisionDate],
           [ApprovedBy],
           [ClosureDate],
           [FormalReportRequired],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.RiskIssue
    WHERE RiskIssueId = @RiskIssueId;
END;
GO
