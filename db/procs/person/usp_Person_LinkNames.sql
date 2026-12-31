-- usp_Person_LinkNames — links stored plain names that are exactly one active person's, after
-- that person becomes known (added, renamed by an administrator, given an account, brought back)
-- or records come back from the recycle bin. @Name limits it to one name, @ProjectId to one
-- project. Never picks between namesakes and skips NameUnverified people. Leaves UpdatedAtUtc
-- and UpdatedBy alone: nobody edited the record. A final report keeps its printed name.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_LinkNames
    @ActorUserId INT,
    @Name        NVARCHAR(255) = NULL,
    @ProjectId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Only NVARCHAR(255) = (SELECT NameKey FROM dbo.ufn_Person_NameKey(@Name));

    CREATE TABLE #Who (
        NameKey     NVARCHAR(255) COLLATE Latin1_General_100_CI_AS NOT NULL PRIMARY KEY,
        PersonId    INT NOT NULL,
        DisplayName NVARCHAR(255) NOT NULL);
    INSERT INTO #Who (NameKey, PersonId, DisplayName)
    SELECT NameKey, MIN(PersonId), MIN(DisplayName)
    FROM app.Person
    WHERE IsDeleted = 0 AND IsActive = 1 AND (@Only IS NULL OR NameKey = @Only)
    GROUP BY NameKey
    HAVING COUNT(*) = 1 AND MAX(CAST(NameUnverified AS TINYINT)) = 0;

    IF NOT EXISTS (SELECT 1 FROM #Who)
        RETURN;

    DECLARE @Work TABLE (EntityName NVARCHAR(100) NOT NULL, EntityId INT NOT NULL);

    BEGIN TRAN;

    UPDATE x SET OwnerPersonId = w.PersonId, [Owner] = NULL
    OUTPUT N'app.RiskIssue', inserted.RiskIssueId INTO @Work
    FROM app.RiskIssue AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.[Owner]) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.OwnerPersonId IS NULL AND x.[Owner] IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET AssigneePersonId = w.PersonId, Assignee = w.DisplayName
    OUTPUT N'app.TodoItem', inserted.TodoItemId INTO @Work
    FROM app.TodoItem AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.Assignee) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.AssigneePersonId IS NULL AND x.Assignee IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET AssignedToPersonId = w.PersonId, AssignedTo = NULL
    OUTPUT N'app.QuestionAnswer', inserted.QuestionAnswerId INTO @Work
    FROM app.QuestionAnswer AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.AssignedTo) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.AssignedToPersonId IS NULL AND x.AssignedTo IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET AssignedToPersonId = w.PersonId, AssignedTo = NULL
    OUTPUT N'app.DailyActivity', inserted.DailyActivityId INTO @Work
    FROM app.DailyActivity AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.AssignedTo) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.AssignedToPersonId IS NULL AND x.AssignedTo IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET RequesterPersonId = w.PersonId, Requester = NULL
    FROM app.DailyActivity AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.Requester) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.RequesterPersonId IS NULL AND x.Requester IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET ProjectManagerPersonId = w.PersonId, ProjectManager = NULL
    FROM app.Project AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.ProjectManager) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.ProjectManagerPersonId IS NULL AND x.ProjectManager IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET BusinessAnalystPersonId = w.PersonId, BusinessAnalyst = NULL
    FROM app.Project AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.BusinessAnalyst) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.BusinessAnalystPersonId IS NULL AND x.BusinessAnalyst IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET ProjectSponsorPersonId = w.PersonId, ProjectSponsor = NULL
    FROM app.Project AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.ProjectSponsor) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.ProjectSponsorPersonId IS NULL AND x.ProjectSponsor IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET OwnerPersonId = w.PersonId, OwnerName = NULL
    FROM app.ProductDescription AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.OwnerName) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.OwnerPersonId IS NULL AND x.OwnerName IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET ApproverPersonId = w.PersonId, ApproverName = NULL
    FROM app.ProductDescription AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.ApproverName) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.ApproverPersonId IS NULL AND x.ApproverName IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET RaisedByPersonId = w.PersonId
    FROM app.RiskIssue AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.RaisedBy) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.RaisedByPersonId IS NULL AND x.RaisedBy IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET ReportAuthorPersonId = w.PersonId
    FROM app.RiskIssue AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.ReportAuthor) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.ReportAuthorPersonId IS NULL AND x.ReportAuthor IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET ApprovedByPersonId = w.PersonId
    FROM app.RiskIssue AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.ApprovedBy) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.ApprovedByPersonId IS NULL AND x.ApprovedBy IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET OwnerPersonId = w.PersonId
    FROM app.GovernanceReport AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.OwnerName) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.OwnerPersonId IS NULL AND x.OwnerName IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    -- An approver row is never linked to some other account's person.
    UPDATE x SET PersonId = w.PersonId
    FROM app.GovernanceReportApproval AS x
    JOIN app.GovernanceReport AS g ON g.ReportId = x.ReportId
    CROSS APPLY dbo.ufn_Person_NameKey(x.[Name]) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    JOIN app.Person AS p ON p.PersonId = w.PersonId
    WHERE x.PersonId IS NULL AND (@ProjectId IS NULL OR g.ProjectId = @ProjectId)
      AND (x.ApproverUserId IS NULL OR p.UserId IS NULL OR p.UserId = x.ApproverUserId);

    UPDATE x SET PersonId = w.PersonId
    FROM app.GovernanceReportDistribution AS x
    JOIN app.GovernanceReport AS g ON g.ReportId = x.ReportId
    CROSS APPLY dbo.ufn_Person_NameKey(x.[Name]) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.PersonId IS NULL AND (@ProjectId IS NULL OR g.ProjectId = @ProjectId);

    UPDATE x SET ContactPersonId = w.PersonId
    FROM app.Supplier AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.ContactPerson) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.ContactPersonId IS NULL AND x.ContactPerson IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET PersonId = w.PersonId
    FROM app.ProjectAssignee AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.PersonName) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.PersonId IS NULL AND x.UserId IS NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET OwnerPersonId = w.PersonId
    FROM app.Note AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.OwnerName) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.OwnerPersonId IS NULL AND x.OwnerName IS NOT NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET OwnerPersonId = w.PersonId
    OUTPUT N'app.FollowOnAction', inserted.FollowOnActionId INTO @Work
    FROM app.FollowOnAction AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.AssignedOwner) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.OwnerPersonId IS NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET ActionOwnerPersonId = w.PersonId
    OUTPUT N'app.Lesson', inserted.LessonId INTO @Work
    FROM app.Lesson AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.ActionOwner) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.ActionOwnerPersonId IS NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET LoggedByPersonId = w.PersonId
    FROM app.Lesson AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.LoggedBy) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.LoggedByPersonId IS NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET OwnerPersonId = w.PersonId
    OUTPUT N'app.ParkingLotItem', inserted.ParkingLotItemId INTO @Work
    FROM app.ParkingLotItem AS x
    CROSS APPLY dbo.ufn_Person_NameKey(x.[Owner]) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.OwnerPersonId IS NULL AND x.StakeholderId IS NULL AND (@ProjectId IS NULL OR x.ProjectId = @ProjectId);

    UPDATE x SET AssigneePersonId = w.PersonId
    OUTPUT N'app.MeetingActionItem', inserted.MeetingActionItemId INTO @Work
    FROM app.MeetingActionItem AS x
    -- An action under a topic or a discussion point has its meeting through that parent.
    LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = x.AgendaItemId
    LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = x.DiscussionPointId
    LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
    LEFT JOIN app.Meeting AS m ON m.MeetingId = COALESCE(x.MeetingId, ag.MeetingId, ag2.MeetingId)
    CROSS APPLY dbo.ufn_Person_NameKey(x.AssigneeOther) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.AssigneePersonId IS NULL AND x.AssignedToStakeholderId IS NULL AND (@ProjectId IS NULL OR m.ProjectId = @ProjectId);

    UPDATE x SET GuestPersonId = w.PersonId
    FROM app.MeetingParticipant AS x
    LEFT JOIN app.Meeting AS m ON m.MeetingId = x.MeetingId
    CROSS APPLY dbo.ufn_Person_NameKey(x.GuestName) AS k
    JOIN #Who AS w ON w.NameKey = k.NameKey
    WHERE x.GuestPersonId IS NULL AND x.StakeholderId IS NULL AND (@ProjectId IS NULL OR m.ProjectId = @ProjectId);

    DECLARE @Entity NVARCHAR(100), @Id INT;
    DECLARE work CURSOR LOCAL FAST_FORWARD FOR SELECT EntityName, EntityId FROM @Work;
    OPEN work;
    FETCH NEXT FROM work INTO @Entity, @Id;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = @Entity, @EntityId = @Id;
        FETCH NEXT FROM work INTO @Entity, @Id;
    END;
    CLOSE work;
    DEALLOCATE work;

    COMMIT;
END;
GO
