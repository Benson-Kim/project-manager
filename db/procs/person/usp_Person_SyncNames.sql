-- usp_Person_SyncNames — columns that hold a person's name beside their id follow a rename or
-- a merge. A final governance report keeps the name it was issued with. Inside the caller's
-- transaction; UpdatedAtUtc and UpdatedBy stay as they were.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_SyncNames
    @PersonId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Name NVARCHAR(255) = (SELECT DisplayName FROM app.Person WHERE PersonId = @PersonId);

    UPDATE app.TodoItem SET Assignee = @Name
    WHERE AssigneePersonId = @PersonId AND IsDeleted = 0
      AND ISNULL(Assignee, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE a SET PersonName = @Name
    FROM app.ProjectAssignee AS a
    WHERE a.PersonId = @PersonId AND a.IsDeleted = 0 AND ISNULL(a.PersonName, N'') COLLATE Latin1_General_BIN2 <> @Name
      -- A member with an account is named by the account.
      AND (a.UserId IS NULL
           OR EXISTS (SELECT 1 FROM auth.[User] AS u WHERE u.UserId = a.UserId AND u.DisplayName = @Name))
      AND NOT EXISTS (SELECT 1 FROM app.ProjectAssignee AS o
                      WHERE o.ProjectId = a.ProjectId AND o.[Role] = a.[Role]
                        AND o.PersonName = @Name AND o.IsDeleted = 0
                        AND o.ProjectAssigneeId <> a.ProjectAssigneeId);
    UPDATE app.RiskIssue SET RaisedBy = @Name
    WHERE RaisedByPersonId = @PersonId AND ISNULL(RaisedBy, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.RiskIssue SET ReportAuthor = @Name
    WHERE ReportAuthorPersonId = @PersonId AND ISNULL(ReportAuthor, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.RiskIssue SET ApprovedBy = @Name
    WHERE ApprovedByPersonId = @PersonId AND ISNULL(ApprovedBy, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.GovernanceReport SET OwnerName = @Name WHERE OwnerPersonId = @PersonId AND ReleaseState <> N'Final'
      AND ISNULL(OwnerName, N'') COLLATE Latin1_General_BIN2 <> @Name;
    -- A final report's printed names are never rewritten.
    UPDATE a SET [Name] = @Name
    FROM app.GovernanceReportApproval AS a
    JOIN app.GovernanceReport AS g ON g.ReportId = a.ReportId
    WHERE a.PersonId = @PersonId AND g.ReleaseState <> N'Final' AND ISNULL(a.[Name], N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE d SET [Name] = @Name
    FROM app.GovernanceReportDistribution AS d
    JOIN app.GovernanceReport AS g ON g.ReportId = d.ReportId
    WHERE d.PersonId = @PersonId AND g.ReleaseState <> N'Final' AND ISNULL(d.[Name], N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.FollowOnAction SET AssignedOwner = @Name
    WHERE OwnerPersonId = @PersonId AND ISNULL(AssignedOwner, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.Lesson SET ActionOwner = @Name
    WHERE ActionOwnerPersonId = @PersonId AND ISNULL(ActionOwner, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.Lesson SET LoggedBy = @Name
    WHERE LoggedByPersonId = @PersonId AND ISNULL(LoggedBy, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.ParkingLotItem SET [Owner] = @Name
    WHERE OwnerPersonId = @PersonId AND ISNULL([Owner], N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.MeetingActionItem SET AssigneeOther = @Name
    WHERE AssigneePersonId = @PersonId AND ISNULL(AssigneeOther, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE x SET GuestName = @Name
    FROM app.MeetingParticipant AS x
    WHERE x.GuestPersonId = @PersonId AND x.IsDeleted = 0 AND ISNULL(x.GuestName, N'') COLLATE Latin1_General_BIN2 <> @Name
      AND NOT EXISTS (SELECT 1 FROM app.MeetingParticipant AS o
                      WHERE o.MeetingId = x.MeetingId AND o.GuestName = @Name AND o.IsDeleted = 0
                        AND o.MeetingParticipantId <> x.MeetingParticipantId);
    UPDATE app.Supplier SET ContactPerson = @Name
    WHERE ContactPersonId = @PersonId AND ISNULL(ContactPerson, N'') COLLATE Latin1_General_BIN2 <> @Name;
    UPDATE app.Note SET OwnerName = LEFT(@Name, 120)
    WHERE OwnerPersonId = @PersonId AND ISNULL(OwnerName, N'') COLLATE Latin1_General_BIN2 <> LEFT(@Name, 120);
END;
GO
