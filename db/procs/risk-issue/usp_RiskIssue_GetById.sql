-- usp_RiskIssue_GetById — fetch one active app.RiskIssue row; THROW 50001 when absent/soft-deleted.
-- Row-level access: @ActorUserId must reach the record's project at Viewer (FORBIDDEN_ROW 50003).
-- Admin role bypass: an Admin actor (role read from auth.User) skips the ProjectAssignee check.
-- Entity app.RiskIssue (source: tblRisksIssuesTracker). Module: risks-issues (#14, ADR-0050).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_GetById
    @RiskIssueId INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10);
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope FROM app.RiskIssue WHERE RiskIssueId = @RiskIssueId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:RiskIssue not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:RiskIssue not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'risks-issues:read', @AllowProjectless = 0;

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
    WHERE RiskIssueId = @RiskIssueId AND IsDeleted = 0;
END;
GO
