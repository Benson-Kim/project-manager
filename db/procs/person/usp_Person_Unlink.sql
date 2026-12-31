-- usp_Person_Unlink — takes a person being removed off every record that names them, leaving
-- their name as text, so the record still reads it and saves. Inside the caller's transaction.
-- To-dos keep their typed name already. UpdatedAtUtc and UpdatedBy stay as they were.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_Unlink
    @PersonId    INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Name NVARCHAR(255) = (SELECT DisplayName FROM app.Person WHERE PersonId = @PersonId);
    DECLARE @Work TABLE (EntityName NVARCHAR(100) NOT NULL, EntityId INT NOT NULL);

    UPDATE app.RiskIssue SET [Owner] = @Name, OwnerPersonId = NULL
    OUTPUT N'app.RiskIssue', inserted.RiskIssueId INTO @Work WHERE OwnerPersonId = @PersonId;
    UPDATE app.TodoItem SET Assignee = @Name, AssigneePersonId = NULL
    OUTPUT N'app.TodoItem', inserted.TodoItemId INTO @Work WHERE AssigneePersonId = @PersonId;
    UPDATE app.QuestionAnswer SET AssignedTo = @Name, AssignedToPersonId = NULL
    OUTPUT N'app.QuestionAnswer', inserted.QuestionAnswerId INTO @Work WHERE AssignedToPersonId = @PersonId;
    UPDATE app.DailyActivity SET AssignedTo = @Name, AssignedToPersonId = NULL
    OUTPUT N'app.DailyActivity', inserted.DailyActivityId INTO @Work WHERE AssignedToPersonId = @PersonId;
    UPDATE app.DailyActivity SET Requester = @Name, RequesterPersonId = NULL WHERE RequesterPersonId = @PersonId;
    UPDATE app.Project SET ProjectManager = @Name, ProjectManagerPersonId = NULL WHERE ProjectManagerPersonId = @PersonId;
    UPDATE app.Project SET BusinessAnalyst = @Name, BusinessAnalystPersonId = NULL WHERE BusinessAnalystPersonId = @PersonId;
    UPDATE app.Project SET ProjectSponsor = @Name, ProjectSponsorPersonId = NULL WHERE ProjectSponsorPersonId = @PersonId;
    UPDATE app.ProductDescription SET OwnerName = @Name, OwnerPersonId = NULL WHERE OwnerPersonId = @PersonId;
    UPDATE app.ProductDescription SET ApproverName = @Name, ApproverPersonId = NULL WHERE ApproverPersonId = @PersonId;
    UPDATE app.Note SET OwnerName = LEFT(@Name, 120), OwnerPersonId = NULL WHERE OwnerPersonId = @PersonId;
    -- These keep the name they were given, so only the link goes.
    UPDATE app.ProjectAssignee SET PersonId = NULL WHERE PersonId = @PersonId;
    UPDATE app.Stakeholder SET PersonId = NULL WHERE PersonId = @PersonId;
    UPDATE app.RiskIssue SET RaisedByPersonId = NULL WHERE RaisedByPersonId = @PersonId;
    UPDATE app.RiskIssue SET ReportAuthorPersonId = NULL WHERE ReportAuthorPersonId = @PersonId;
    UPDATE app.RiskIssue SET ApprovedByPersonId = NULL WHERE ApprovedByPersonId = @PersonId;
    UPDATE app.GovernanceReport SET OwnerPersonId = NULL WHERE OwnerPersonId = @PersonId;
    UPDATE app.GovernanceReportApproval SET PersonId = NULL WHERE PersonId = @PersonId;
    UPDATE app.GovernanceReportDistribution SET PersonId = NULL WHERE PersonId = @PersonId;
    UPDATE app.FollowOnAction SET OwnerPersonId = NULL
    OUTPUT N'app.FollowOnAction', inserted.FollowOnActionId INTO @Work WHERE OwnerPersonId = @PersonId;
    UPDATE app.Lesson SET ActionOwnerPersonId = NULL
    OUTPUT N'app.Lesson', inserted.LessonId INTO @Work WHERE ActionOwnerPersonId = @PersonId;
    UPDATE app.Lesson SET LoggedByPersonId = NULL WHERE LoggedByPersonId = @PersonId;
    UPDATE app.ParkingLotItem SET OwnerPersonId = NULL
    OUTPUT N'app.ParkingLotItem', inserted.ParkingLotItemId INTO @Work WHERE OwnerPersonId = @PersonId;
    UPDATE app.MeetingActionItem SET AssigneePersonId = NULL
    OUTPUT N'app.MeetingActionItem', inserted.MeetingActionItemId INTO @Work WHERE AssigneePersonId = @PersonId;
    UPDATE app.MeetingParticipant SET GuestPersonId = NULL WHERE GuestPersonId = @PersonId;
    UPDATE app.Supplier SET ContactPersonId = NULL WHERE ContactPersonId = @PersonId;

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
END;
GO
