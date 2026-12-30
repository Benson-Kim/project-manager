-- Records that already hold a person's name are linked to that person: one active person has
-- the name, compared as typed names are. A person with an account whose name was changed by
-- someone other than an administrator is marked first and never linked to. Work a new link gives
-- someone gets its row in the assignment index, which only a save would add. A final report keeps
-- its printed name. Leaves UpdatedAtUtc and UpdatedBy alone. Idempotent.
USE ProjectManager;
GO
SET XACT_ABORT ON;

IF OBJECT_ID(N'tempdb..#Names') IS NOT NULL DROP TABLE #Names;
CREATE TABLE #Names (
    Raw NVARCHAR(400) COLLATE Latin1_General_100_BIN2 NOT NULL,
    NameKey AS (CAST(LEFT(LTRIM(RTRIM(
        REPLACE(REPLACE(REPLACE(
            REPLACE(REPLACE(REPLACE(REPLACE(Raw COLLATE Latin1_General_100_BIN2,
                NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' '), NCHAR(160), N' '),
            N' ', NCHAR(1) + NCHAR(2)), NCHAR(2) + NCHAR(1), N''), NCHAR(1) + NCHAR(2), N' '))), 255)
        AS NVARCHAR(255)) COLLATE Latin1_General_100_CI_AS) PERSISTED);
INSERT INTO #Names (Raw)
SELECT n.Raw
FROM (
    SELECT [Owner] COLLATE Latin1_General_100_BIN2 FROM app.RiskIssue
    UNION
    SELECT RaisedBy COLLATE Latin1_General_100_BIN2 FROM app.RiskIssue
    UNION
    SELECT ReportAuthor COLLATE Latin1_General_100_BIN2 FROM app.RiskIssue
    UNION
    SELECT ApprovedBy COLLATE Latin1_General_100_BIN2 FROM app.RiskIssue
    UNION
    SELECT Assignee COLLATE Latin1_General_100_BIN2 FROM app.TodoItem
    UNION
    SELECT AssignedTo COLLATE Latin1_General_100_BIN2 FROM app.QuestionAnswer
    UNION
    SELECT AssignedTo COLLATE Latin1_General_100_BIN2 FROM app.DailyActivity
    UNION
    SELECT Requester COLLATE Latin1_General_100_BIN2 FROM app.DailyActivity
    UNION
    SELECT ProjectManager COLLATE Latin1_General_100_BIN2 FROM app.Project
    UNION
    SELECT BusinessAnalyst COLLATE Latin1_General_100_BIN2 FROM app.Project
    UNION
    SELECT ProjectSponsor COLLATE Latin1_General_100_BIN2 FROM app.Project
    UNION
    SELECT OwnerName COLLATE Latin1_General_100_BIN2 FROM app.ProductDescription
    UNION
    SELECT ApproverName COLLATE Latin1_General_100_BIN2 FROM app.ProductDescription
    UNION
    SELECT OwnerName COLLATE Latin1_General_100_BIN2 FROM app.GovernanceReport
    UNION
    SELECT [Name] COLLATE Latin1_General_100_BIN2 FROM app.GovernanceReportApproval
    UNION
    SELECT [Name] COLLATE Latin1_General_100_BIN2 FROM app.GovernanceReportDistribution
    UNION
    SELECT ContactPerson COLLATE Latin1_General_100_BIN2 FROM app.Supplier
    UNION
    SELECT PersonName COLLATE Latin1_General_100_BIN2 FROM app.ProjectAssignee
    UNION
    SELECT OwnerName COLLATE Latin1_General_100_BIN2 FROM app.Note
    UNION
    SELECT AssignedOwner COLLATE Latin1_General_100_BIN2 FROM app.FollowOnAction
    UNION
    SELECT ActionOwner COLLATE Latin1_General_100_BIN2 FROM app.Lesson
    UNION
    SELECT LoggedBy COLLATE Latin1_General_100_BIN2 FROM app.Lesson
    UNION
    SELECT [Owner] COLLATE Latin1_General_100_BIN2 FROM app.ParkingLotItem
    UNION
    SELECT AssigneeOther COLLATE Latin1_General_100_BIN2 FROM app.MeetingActionItem
    UNION
    SELECT GuestName COLLATE Latin1_General_100_BIN2 FROM app.MeetingParticipant
) AS n (Raw)
WHERE NULLIF(LTRIM(RTRIM(n.Raw)), N'') IS NOT NULL;

BEGIN TRAN;

UPDATE app.Person SET NameUnverified = 1
WHERE NameUnverified = 0 AND PersonId IN (
    SELECT p.PersonId
    FROM app.Person AS p
    WHERE p.UserId IS NOT NULL
      AND EXISTS (
          SELECT 1
          FROM audit.AuditLog AS a
          JOIN auth.[User] AS u ON u.UserId = a.ActorUserId
          JOIN auth.Role AS r ON r.RoleId = u.RoleId AND r.[Name] <> N'Admin'
          WHERE a.EntityName = N'app.Person' AND a.Action = N'Update'
            AND a.EntityId = CAST(p.PersonId AS NVARCHAR(64))
            AND JSON_VALUE(a.BeforeJson, '$.DisplayName') <> JSON_VALUE(a.AfterJson, '$.DisplayName')
            -- An administrator's later save of the person stands behind the name.
            AND NOT EXISTS (
                SELECT 1
                FROM audit.AuditLog AS later
                JOIN auth.[User] AS lu ON lu.UserId = later.ActorUserId
                JOIN auth.Role AS lr ON lr.RoleId = lu.RoleId AND lr.[Name] = N'Admin'
                WHERE later.EntityName = N'app.Person' AND later.Action = N'Update'
                  AND later.EntityId = a.EntityId AND later.AuditLogId > a.AuditLogId)));

IF OBJECT_ID(N'tempdb..#Who') IS NOT NULL DROP TABLE #Who;
CREATE TABLE #Who (
    NameKey     NVARCHAR(255) COLLATE Latin1_General_100_CI_AS NOT NULL PRIMARY KEY,
    PersonId    INT NOT NULL,
    DisplayName NVARCHAR(255) NOT NULL,
    UserId      INT NULL);
INSERT INTO #Who (NameKey, PersonId, DisplayName, UserId)
SELECT NameKey, MIN(PersonId), MIN(DisplayName), MIN(UserId)
FROM app.Person
WHERE IsDeleted = 0 AND IsActive = 1
GROUP BY NameKey
HAVING COUNT(*) = 1 AND MAX(CAST(NameUnverified AS TINYINT)) = 0;

DECLARE @Linked TABLE (
    EntityName NVARCHAR(100) NOT NULL,
    ColumnName NVARCHAR(60)  NOT NULL,
    EntityId   INT           NOT NULL,
    PersonId   INT           NOT NULL,
    OldText    NVARCHAR(400) NULL);

UPDATE x SET OwnerPersonId = w.PersonId, [Owner] = NULL
OUTPUT N'app.RiskIssue', N'OwnerPersonId', inserted.RiskIssueId, inserted.OwnerPersonId, deleted.[Owner] INTO @Linked
FROM app.RiskIssue AS x
JOIN #Names AS n ON n.Raw = x.[Owner] COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.OwnerPersonId IS NULL;

UPDATE x SET RaisedByPersonId = w.PersonId
OUTPUT N'app.RiskIssue', N'RaisedByPersonId', inserted.RiskIssueId, inserted.RaisedByPersonId, deleted.RaisedBy INTO @Linked
FROM app.RiskIssue AS x
JOIN #Names AS n ON n.Raw = x.RaisedBy COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.RaisedByPersonId IS NULL;

UPDATE x SET ReportAuthorPersonId = w.PersonId
OUTPUT N'app.RiskIssue', N'ReportAuthorPersonId', inserted.RiskIssueId, inserted.ReportAuthorPersonId, deleted.ReportAuthor INTO @Linked
FROM app.RiskIssue AS x
JOIN #Names AS n ON n.Raw = x.ReportAuthor COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.ReportAuthorPersonId IS NULL;

UPDATE x SET ApprovedByPersonId = w.PersonId
OUTPUT N'app.RiskIssue', N'ApprovedByPersonId', inserted.RiskIssueId, inserted.ApprovedByPersonId, deleted.ApprovedBy INTO @Linked
FROM app.RiskIssue AS x
JOIN #Names AS n ON n.Raw = x.ApprovedBy COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.ApprovedByPersonId IS NULL;

UPDATE x SET AssigneePersonId = w.PersonId, Assignee = w.DisplayName
OUTPUT N'app.TodoItem', N'AssigneePersonId', inserted.TodoItemId, inserted.AssigneePersonId, deleted.Assignee INTO @Linked
FROM app.TodoItem AS x
JOIN #Names AS n ON n.Raw = x.Assignee COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.AssigneePersonId IS NULL;

UPDATE x SET AssignedToPersonId = w.PersonId, AssignedTo = NULL
OUTPUT N'app.QuestionAnswer', N'AssignedToPersonId', inserted.QuestionAnswerId, inserted.AssignedToPersonId, deleted.AssignedTo INTO @Linked
FROM app.QuestionAnswer AS x
JOIN #Names AS n ON n.Raw = x.AssignedTo COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.AssignedToPersonId IS NULL;

UPDATE x SET AssignedToPersonId = w.PersonId, AssignedTo = NULL
OUTPUT N'app.DailyActivity', N'AssignedToPersonId', inserted.DailyActivityId, inserted.AssignedToPersonId, deleted.AssignedTo INTO @Linked
FROM app.DailyActivity AS x
JOIN #Names AS n ON n.Raw = x.AssignedTo COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.AssignedToPersonId IS NULL;

UPDATE x SET RequesterPersonId = w.PersonId, Requester = NULL
OUTPUT N'app.DailyActivity', N'RequesterPersonId', inserted.DailyActivityId, inserted.RequesterPersonId, deleted.Requester INTO @Linked
FROM app.DailyActivity AS x
JOIN #Names AS n ON n.Raw = x.Requester COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.RequesterPersonId IS NULL;

UPDATE x SET ProjectManagerPersonId = w.PersonId, ProjectManager = NULL
OUTPUT N'app.Project', N'ProjectManagerPersonId', inserted.ProjectId, inserted.ProjectManagerPersonId, deleted.ProjectManager INTO @Linked
FROM app.Project AS x
JOIN #Names AS n ON n.Raw = x.ProjectManager COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.ProjectManagerPersonId IS NULL;

UPDATE x SET BusinessAnalystPersonId = w.PersonId, BusinessAnalyst = NULL
OUTPUT N'app.Project', N'BusinessAnalystPersonId', inserted.ProjectId, inserted.BusinessAnalystPersonId, deleted.BusinessAnalyst INTO @Linked
FROM app.Project AS x
JOIN #Names AS n ON n.Raw = x.BusinessAnalyst COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.BusinessAnalystPersonId IS NULL;

UPDATE x SET ProjectSponsorPersonId = w.PersonId, ProjectSponsor = NULL
OUTPUT N'app.Project', N'ProjectSponsorPersonId', inserted.ProjectId, inserted.ProjectSponsorPersonId, deleted.ProjectSponsor INTO @Linked
FROM app.Project AS x
JOIN #Names AS n ON n.Raw = x.ProjectSponsor COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.ProjectSponsorPersonId IS NULL;

UPDATE x SET OwnerPersonId = w.PersonId, OwnerName = NULL
OUTPUT N'app.ProductDescription', N'OwnerPersonId', inserted.ProductDescriptionId, inserted.OwnerPersonId, deleted.OwnerName INTO @Linked
FROM app.ProductDescription AS x
JOIN #Names AS n ON n.Raw = x.OwnerName COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.OwnerPersonId IS NULL;

UPDATE x SET ApproverPersonId = w.PersonId, ApproverName = NULL
OUTPUT N'app.ProductDescription', N'ApproverPersonId', inserted.ProductDescriptionId, inserted.ApproverPersonId, deleted.ApproverName INTO @Linked
FROM app.ProductDescription AS x
JOIN #Names AS n ON n.Raw = x.ApproverName COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.ApproverPersonId IS NULL;

UPDATE x SET OwnerPersonId = w.PersonId
OUTPUT N'app.GovernanceReport', N'OwnerPersonId', inserted.ReportId, inserted.OwnerPersonId, deleted.OwnerName INTO @Linked
FROM app.GovernanceReport AS x
JOIN #Names AS n ON n.Raw = x.OwnerName COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.OwnerPersonId IS NULL;

UPDATE x SET PersonId = w.PersonId
OUTPUT N'app.GovernanceReportApproval', N'PersonId', inserted.ApprovalId, inserted.PersonId, deleted.[Name] INTO @Linked
FROM app.GovernanceReportApproval AS x
JOIN #Names AS n ON n.Raw = x.[Name] COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.PersonId IS NULL
  AND (x.ApproverUserId IS NULL OR w.UserId IS NULL OR w.UserId = x.ApproverUserId);

UPDATE x SET PersonId = w.PersonId
OUTPUT N'app.GovernanceReportDistribution', N'PersonId', inserted.DistributionId, inserted.PersonId, deleted.[Name] INTO @Linked
FROM app.GovernanceReportDistribution AS x
JOIN #Names AS n ON n.Raw = x.[Name] COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.PersonId IS NULL;

UPDATE x SET ContactPersonId = w.PersonId
OUTPUT N'app.Supplier', N'ContactPersonId', inserted.SupplierId, inserted.ContactPersonId, deleted.ContactPerson INTO @Linked
FROM app.Supplier AS x
JOIN #Names AS n ON n.Raw = x.ContactPerson COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.ContactPersonId IS NULL;

UPDATE x SET PersonId = w.PersonId
OUTPUT N'app.ProjectAssignee', N'PersonId', inserted.ProjectAssigneeId, inserted.PersonId, deleted.PersonName INTO @Linked
FROM app.ProjectAssignee AS x
JOIN #Names AS n ON n.Raw = x.PersonName COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.PersonId IS NULL AND x.UserId IS NULL;

UPDATE x SET OwnerPersonId = w.PersonId
OUTPUT N'app.Note', N'OwnerPersonId', inserted.NoteId, inserted.OwnerPersonId, deleted.OwnerName INTO @Linked
FROM app.Note AS x
JOIN #Names AS n ON n.Raw = x.OwnerName COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.OwnerPersonId IS NULL;

UPDATE x SET OwnerPersonId = w.PersonId
OUTPUT N'app.FollowOnAction', N'OwnerPersonId', inserted.FollowOnActionId, inserted.OwnerPersonId, deleted.AssignedOwner INTO @Linked
FROM app.FollowOnAction AS x
JOIN #Names AS n ON n.Raw = x.AssignedOwner COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.OwnerPersonId IS NULL;

UPDATE x SET ActionOwnerPersonId = w.PersonId
OUTPUT N'app.Lesson', N'ActionOwnerPersonId', inserted.LessonId, inserted.ActionOwnerPersonId, deleted.ActionOwner INTO @Linked
FROM app.Lesson AS x
JOIN #Names AS n ON n.Raw = x.ActionOwner COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.ActionOwnerPersonId IS NULL;

UPDATE x SET LoggedByPersonId = w.PersonId
OUTPUT N'app.Lesson', N'LoggedByPersonId', inserted.LessonId, inserted.LoggedByPersonId, deleted.LoggedBy INTO @Linked
FROM app.Lesson AS x
JOIN #Names AS n ON n.Raw = x.LoggedBy COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.LoggedByPersonId IS NULL;

UPDATE x SET OwnerPersonId = w.PersonId
OUTPUT N'app.ParkingLotItem', N'OwnerPersonId', inserted.ParkingLotItemId, inserted.OwnerPersonId, deleted.[Owner] INTO @Linked
FROM app.ParkingLotItem AS x
JOIN #Names AS n ON n.Raw = x.[Owner] COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.OwnerPersonId IS NULL AND x.StakeholderId IS NULL;

UPDATE x SET AssigneePersonId = w.PersonId
OUTPUT N'app.MeetingActionItem', N'AssigneePersonId', inserted.MeetingActionItemId, inserted.AssigneePersonId, deleted.AssigneeOther INTO @Linked
FROM app.MeetingActionItem AS x
JOIN #Names AS n ON n.Raw = x.AssigneeOther COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.AssigneePersonId IS NULL AND x.AssignedToStakeholderId IS NULL;

UPDATE x SET GuestPersonId = w.PersonId
OUTPUT N'app.MeetingParticipant', N'GuestPersonId', inserted.MeetingParticipantId, inserted.GuestPersonId, deleted.GuestName INTO @Linked
FROM app.MeetingParticipant AS x
JOIN #Names AS n ON n.Raw = x.GuestName COLLATE Latin1_General_100_BIN2
JOIN #Who AS w ON w.NameKey = n.NameKey
WHERE x.GuestPersonId IS NULL AND x.StakeholderId IS NULL;

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.RiskIssue', t.RiskIssueId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.[Description], 300))), N''), CONCAT(N'RiskIssue #', t.RiskIssueId)),
       CAST(t.DueDate AS DATE), CASE WHEN t.[Status] = N'Closed' THEN N'Done' ELSE N'Open' END, NULL, t.CreatedBy
FROM app.RiskIssue AS t
JOIN @Linked AS l ON l.EntityName = N'app.RiskIssue' AND l.ColumnName = N'OwnerPersonId' AND l.EntityId = t.RiskIssueId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE t.IsDeleted = 0 AND pr.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.RiskIssue' AND held.EntityId = t.RiskIssueId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.TodoItem', t.TodoItemId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.TodoItem, 300))), N''), CONCAT(N'TodoItem #', t.TodoItemId)),
       CAST(t.DueDate AS DATE), CASE WHEN t.[Status] IN (N'Completed', N'Cancelled') THEN N'Done' ELSE N'Open' END, CASE WHEN t.EffortHours >= 0 THEN t.EffortHours END, t.CreatedBy
FROM app.TodoItem AS t
JOIN @Linked AS l ON l.EntityName = N'app.TodoItem' AND l.ColumnName = N'AssigneePersonId' AND l.EntityId = t.TodoItemId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE t.IsDeleted = 0 AND (t.ProjectId IS NULL OR pr.IsDeleted = 0)
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.TodoItem' AND held.EntityId = t.TodoItemId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.QuestionAnswer', t.QuestionAnswerId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.Question, 300))), N''), CONCAT(N'QuestionAnswer #', t.QuestionAnswerId)),
       NULL, CASE WHEN NULLIF(LTRIM(RTRIM(CAST(t.Answer AS NVARCHAR(4000)))), N'') IS NOT NULL THEN N'Done' ELSE N'Open' END, NULL, t.CreatedBy
FROM app.QuestionAnswer AS t
JOIN @Linked AS l ON l.EntityName = N'app.QuestionAnswer' AND l.ColumnName = N'AssignedToPersonId' AND l.EntityId = t.QuestionAnswerId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE t.IsDeleted = 0 AND pr.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.QuestionAnswer' AND held.EntityId = t.QuestionAnswerId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.DailyActivity', t.DailyActivityId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(COALESCE(NULLIF(LTRIM(RTRIM(t.Task)), N''), t.MyActivity), 300))), N''), CONCAT(N'DailyActivity #', t.DailyActivityId)),
       CAST(t.ActivityDate AS DATE), CASE WHEN t.[Status] IN (N'Completed', N'Cancelled') THEN N'Done' ELSE N'Open' END, NULL, t.CreatedBy
FROM app.DailyActivity AS t
JOIN @Linked AS l ON l.EntityName = N'app.DailyActivity' AND l.ColumnName = N'AssignedToPersonId' AND l.EntityId = t.DailyActivityId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE t.IsDeleted = 0 AND (t.ProjectId IS NULL OR pr.IsDeleted = 0)
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.DailyActivity' AND held.EntityId = t.DailyActivityId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.FollowOnAction', t.FollowOnActionId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.Title, 300))), N''), CONCAT(N'FollowOnAction #', t.FollowOnActionId)),
       t.TargetDate, CASE WHEN t.[Status] = N'Completed' THEN N'Done' ELSE N'Open' END, NULL, t.CreatedBy
FROM app.FollowOnAction AS t
JOIN @Linked AS l ON l.EntityName = N'app.FollowOnAction' AND l.ColumnName = N'OwnerPersonId' AND l.EntityId = t.FollowOnActionId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE t.IsDeleted = 0 AND pr.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.FollowOnAction' AND held.EntityId = t.FollowOnActionId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.Lesson', t.LessonId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.Recommendations, 300))), N''), CONCAT(N'Lesson #', t.LessonId)),
       NULL, CASE WHEN t.ActionStatus IN (N'Embedded', N'Closed') THEN N'Done' ELSE N'Open' END, NULL, t.CreatedBy
FROM app.Lesson AS t
JOIN @Linked AS l ON l.EntityName = N'app.Lesson' AND l.ColumnName = N'ActionOwnerPersonId' AND l.EntityId = t.LessonId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE t.IsDeleted = 0 AND pr.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.Lesson' AND held.EntityId = t.LessonId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.ParkingLotItem', t.ParkingLotItemId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.ParkingLotItem, 300))), N''), CONCAT(N'ParkingLotItem #', t.ParkingLotItemId)),
       NULL, CASE WHEN t.[Status] = N'Resolved' OR t.IsStrikethrough = 1 THEN N'Done' ELSE N'Open' END, NULL, t.CreatedBy
FROM app.ParkingLotItem AS t
JOIN @Linked AS l ON l.EntityName = N'app.ParkingLotItem' AND l.ColumnName = N'OwnerPersonId' AND l.EntityId = t.ParkingLotItemId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE t.IsDeleted = 0 AND pr.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.ParkingLotItem' AND held.EntityId = t.ParkingLotItemId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, m.ProjectId, N'app.MeetingActionItem', t.MeetingActionItemId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.[Action], 300))), N''), CONCAT(N'MeetingActionItem #', t.MeetingActionItemId)),
       CAST(t.DueDate AS DATE), CASE t.[Status] WHEN 'completed' THEN N'Done' WHEN 'on-hold' THEN N'OnHold' ELSE N'Open' END, NULL, t.CreatedBy
FROM app.MeetingActionItem AS t
LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = t.AgendaItemId
LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = t.DiscussionPointId
LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
JOIN app.Meeting AS m ON m.MeetingId = COALESCE(t.MeetingId, ag.MeetingId, ag2.MeetingId) AND m.IsDeleted = 0
JOIN @Linked AS l ON l.EntityName = N'app.MeetingActionItem' AND l.ColumnName = N'AssigneePersonId' AND l.EntityId = t.MeetingActionItemId
LEFT JOIN app.Project AS pr ON pr.ProjectId = m.ProjectId
WHERE t.IsDeleted = 0 AND pr.IsDeleted = 0
  AND (t.AgendaItemId IS NULL OR ag.IsDeleted = 0) AND (t.DiscussionPointId IS NULL OR dp.IsDeleted = 0)
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS held
                  WHERE held.EntityName = N'app.MeetingActionItem' AND held.EntityId = t.MeetingActionItemId
                    AND held.PersonId = l.PersonId AND held.IsDeleted = 0);

-- One entry holds what every link was made from.
DECLARE @By INT = (SELECT MIN(u.UserId) FROM auth.[User] AS u
                   JOIN auth.Role AS r ON r.RoleId = u.RoleId AND r.[Name] = N'Admin'
                   WHERE u.IsDeleted = 0);
IF @By IS NOT NULL AND EXISTS (SELECT 1 FROM @Linked)
    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@By, N'Link', N'app.Person', N'0', N'Names linked to people on upgrade',
            (SELECT EntityName, ColumnName, EntityId, PersonId, OldText FROM @Linked FOR JSON PATH));

SELECT EntityName, ColumnName, COUNT(*) AS Linked FROM @Linked GROUP BY EntityName, ColumnName;

COMMIT;

DROP TABLE #Names;
DROP TABLE #Who;
GO
