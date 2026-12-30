-- usp_Person_Merge — two directory entries turn out to be one human (ADR-0083: the backfill and
-- typed names produce duplicates, and a person resolves them here). Everything that points at
-- the source points at the target afterwards, and the source is soft-deleted.
--   * Repointed: project members, stakeholder rows, the project's manager / analyst / sponsor,
--     risk owners, activity assignees and requesters, to-do assignees, question assignees, note
--     owners, product owners and approvers, days off, and the assignment index.
--   * Refused 50005 DUPLICATE when both hold a live stakeholder row in one project: which of the
--     two rows survives is a decision for a person on that project's register.
--   * Refused 50004 VALIDATION when both sign in: one person has at most one account.
--   * The source's account and email move to the target when the target has none.
--   * A day off both marked keeps the target's; an assignment both hold keeps the target's.
-- @RowVer is the source's: it is the row this removes. THROW 50001, 50002, 50003 (Admin only).
-- One audit row (Merge) on the target, holding both rows before and the target after.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_Merge
    @ActorUserId    INT,
    @SourcePersonId INT,
    @TargetPersonId INT,
    @RowVer         BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can merge people', 1;

    IF @SourcePersonId IS NULL OR @TargetPersonId IS NULL OR @SourcePersonId = @TargetPersonId
        THROW 50004, N'VALIDATION:Choose two different people to merge', 1;

    BEGIN TRAN;

    DECLARE @SourceUserId INT, @SourceEmail NVARCHAR(320), @SourceFound BIT = 0,
            @TargetUserId INT, @TargetEmail NVARCHAR(320), @TargetName NVARCHAR(200), @TargetFound BIT = 0;
    SELECT @SourceUserId = UserId, @SourceEmail = Email, @SourceFound = 1
    FROM app.Person WITH (UPDLOCK, HOLDLOCK) WHERE PersonId = @SourcePersonId AND IsDeleted = 0;
    SELECT @TargetUserId = UserId, @TargetEmail = Email, @TargetName = DisplayName, @TargetFound = 1
    FROM app.Person WITH (UPDLOCK, HOLDLOCK) WHERE PersonId = @TargetPersonId AND IsDeleted = 0;
    IF @SourceFound = 0 OR @TargetFound = 0
        THROW 50001, N'NOT_FOUND:Person not found', 1;

    IF @SourceUserId IS NOT NULL AND @TargetUserId IS NOT NULL
        THROW 50004, N'VALIDATION:Both people sign in. Deactivate one account before merging', 1;

    IF EXISTS (SELECT 1
               FROM app.Stakeholder AS s WITH (UPDLOCK, HOLDLOCK)
               JOIN app.Stakeholder AS t ON t.ProjectId = s.ProjectId AND t.PersonId = @TargetPersonId AND t.IsDeleted = 0
               WHERE s.PersonId = @SourcePersonId AND s.IsDeleted = 0)
        THROW 50005, N'DUPLICATE:Both people are stakeholders of the same project. Remove one of those rows first', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT PersonId, DisplayName, Email, UserId, IsActive, IsExternal
         FROM app.Person WHERE PersonId IN (@SourcePersonId, @TargetPersonId)
         ORDER BY PersonId
         FOR JSON PATH, INCLUDE_NULL_VALUES);

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    UPDATE app.Person
    SET IsDeleted = 1, IsActive = 0, UserId = NULL, Email = NULL,
        DeletedAtUtc = @Now, DeletedBy = @ActorUserId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    WHERE PersonId = @SourcePersonId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This person was changed by someone else. Open them again', 1;

    UPDATE app.Person
    SET UserId = COALESCE(UserId, @SourceUserId),
        Email = COALESCE(Email, @SourceEmail),
        UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    WHERE PersonId = @TargetPersonId;

    UPDATE app.ProjectAssignee SET PersonId = @TargetPersonId WHERE PersonId = @SourcePersonId;
    UPDATE app.Stakeholder SET PersonId = @TargetPersonId WHERE PersonId = @SourcePersonId;
    UPDATE app.Project SET ProjectManagerPersonId = @TargetPersonId WHERE ProjectManagerPersonId = @SourcePersonId;
    UPDATE app.Project SET BusinessAnalystPersonId = @TargetPersonId WHERE BusinessAnalystPersonId = @SourcePersonId;
    UPDATE app.Project SET ProjectSponsorPersonId = @TargetPersonId WHERE ProjectSponsorPersonId = @SourcePersonId;
    UPDATE app.RiskIssue SET OwnerPersonId = @TargetPersonId WHERE OwnerPersonId = @SourcePersonId;
    UPDATE app.DailyActivity SET AssignedToPersonId = @TargetPersonId WHERE AssignedToPersonId = @SourcePersonId;
    UPDATE app.DailyActivity SET RequesterPersonId = @TargetPersonId WHERE RequesterPersonId = @SourcePersonId;
    UPDATE app.TodoItem SET AssigneePersonId = @TargetPersonId WHERE AssigneePersonId = @SourcePersonId;
    UPDATE app.QuestionAnswer SET AssignedToPersonId = @TargetPersonId WHERE AssignedToPersonId = @SourcePersonId;
    UPDATE app.Note SET OwnerPersonId = @TargetPersonId WHERE OwnerPersonId = @SourcePersonId;
    UPDATE app.ProductDescription SET OwnerPersonId = @TargetPersonId WHERE OwnerPersonId = @SourcePersonId;
    UPDATE app.ProductDescription SET ApproverPersonId = @TargetPersonId WHERE ApproverPersonId = @SourcePersonId;

    UPDATE app.RiskIssue SET RaisedByPersonId = @TargetPersonId WHERE RaisedByPersonId = @SourcePersonId;
    UPDATE app.RiskIssue SET ReportAuthorPersonId = @TargetPersonId WHERE ReportAuthorPersonId = @SourcePersonId;
    UPDATE app.RiskIssue SET ApprovedByPersonId = @TargetPersonId WHERE ApprovedByPersonId = @SourcePersonId;
    UPDATE app.GovernanceReport SET OwnerPersonId = @TargetPersonId WHERE OwnerPersonId = @SourcePersonId;
    UPDATE app.GovernanceReportApproval SET PersonId = @TargetPersonId WHERE PersonId = @SourcePersonId;
    UPDATE app.GovernanceReportDistribution SET PersonId = @TargetPersonId WHERE PersonId = @SourcePersonId;
    UPDATE app.FollowOnAction SET OwnerPersonId = @TargetPersonId WHERE OwnerPersonId = @SourcePersonId;
    UPDATE app.Lesson SET ActionOwnerPersonId = @TargetPersonId WHERE ActionOwnerPersonId = @SourcePersonId;
    UPDATE app.Lesson SET LoggedByPersonId = @TargetPersonId WHERE LoggedByPersonId = @SourcePersonId;
    UPDATE app.ParkingLotItem SET OwnerPersonId = @TargetPersonId WHERE OwnerPersonId = @SourcePersonId;
    UPDATE app.MeetingActionItem SET AssigneePersonId = @TargetPersonId WHERE AssigneePersonId = @SourcePersonId;
    UPDATE app.MeetingParticipant SET GuestPersonId = @TargetPersonId WHERE GuestPersonId = @SourcePersonId;
    UPDATE app.Supplier SET ContactPersonId = @TargetPersonId WHERE ContactPersonId = @SourcePersonId;

    UPDATE d SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.NonWorkingDay AS d
    WHERE d.PersonId = @SourcePersonId AND d.IsDeleted = 0
      AND EXISTS (SELECT 1 FROM app.NonWorkingDay AS t
                  WHERE t.PersonId = @TargetPersonId AND t.[Date] = d.[Date] AND t.IsDeleted = 0
                    AND t.DayKind = d.DayKind AND ISNULL(t.Note, N'') = ISNULL(d.Note, N''));
    UPDATE app.NonWorkingDay
    SET PersonId = @TargetPersonId
    WHERE PersonId = @SourcePersonId;

    UPDATE a SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.Assignment AS a
    WHERE a.PersonId = @SourcePersonId AND a.IsDeleted = 0
      AND EXISTS (SELECT 1 FROM app.Assignment AS t
                  WHERE t.PersonId = @TargetPersonId AND t.EntityName = a.EntityName
                    AND t.EntityId = a.EntityId AND t.IsDeleted = 0);
    UPDATE app.Assignment
    SET PersonId = @TargetPersonId, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    WHERE PersonId = @SourcePersonId AND IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Merge', N'app.Person', CAST(@TargetPersonId AS NVARCHAR(64)), @TargetName, @Before,
            (SELECT PersonId, DisplayName, Email, UserId, IsActive, IsExternal, @SourcePersonId AS MergedPersonId
             FROM app.Person WHERE PersonId = @TargetPersonId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    -- After the commit, one statement at a time: a save holds its record while it reads the
    -- person, so writing records while the person is held would deadlock with it.
    EXEC internal.usp_Person_SyncNames @PersonId = @TargetPersonId;

    BEGIN TRAN;
    -- One person fewer can leave a name that is one person's again.
    EXEC internal.usp_Person_LinkNames @ActorUserId = @ActorUserId, @Name = @TargetName;
    COMMIT;

    SELECT PersonId, CAST(RowVer AS BIGINT) AS RowVer FROM app.Person WHERE PersonId = @TargetPersonId;
END;
GO
