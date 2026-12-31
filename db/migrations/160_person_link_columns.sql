-- Person links for names that are still plain text, and the key names are matched by.
-- NameKey is indexed so matching a typed name is a seek; its expression is the same as
-- dbo.ufn_Person_NameKey (a computed column cannot use the function: migrations run first).
-- NameUnverified marks a name set by someone other than an administrator: an already stored
-- name is never linked to such a person, so renaming oneself cannot claim another's records.
-- The new links keep the text beside the id. Note owners do too, so their CHECK goes.
USE ProjectManager;
GO
IF COL_LENGTH(N'app.Person', N'NameKey') IS NULL
    ALTER TABLE app.Person ADD NameKey AS (CAST(LEFT(LTRIM(RTRIM(
        REPLACE(REPLACE(REPLACE(
            REPLACE(REPLACE(REPLACE(REPLACE(DisplayName COLLATE Latin1_General_100_BIN2,
                NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' '), NCHAR(160), N' '),
            N' ', NCHAR(1) + NCHAR(2)), NCHAR(2) + NCHAR(1), N''), NCHAR(1) + NCHAR(2), N' '))), 255)
        AS NVARCHAR(255)) COLLATE Latin1_General_100_CI_AS) PERSISTED;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Person_NameKey' AND object_id = OBJECT_ID(N'app.Person'))
    CREATE INDEX IX_Person_NameKey ON app.Person (NameKey) INCLUDE (IsActive, IsDeleted, DisplayName);
GO
IF COL_LENGTH(N'app.Person', N'NameUnverified') IS NULL
    ALTER TABLE app.Person ADD NameUnverified BIT NOT NULL CONSTRAINT DF_Person_NameUnverified DEFAULT (0);
GO
IF COL_LENGTH(N'app.RiskIssue', N'RaisedByPersonId') IS NULL
    ALTER TABLE app.RiskIssue ADD RaisedByPersonId INT NULL
        CONSTRAINT FK_RiskIssue_RaisedByPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.RiskIssue', N'ReportAuthorPersonId') IS NULL
    ALTER TABLE app.RiskIssue ADD ReportAuthorPersonId INT NULL
        CONSTRAINT FK_RiskIssue_ReportAuthorPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.RiskIssue', N'ApprovedByPersonId') IS NULL
    ALTER TABLE app.RiskIssue ADD ApprovedByPersonId INT NULL
        CONSTRAINT FK_RiskIssue_ApprovedByPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.GovernanceReport', N'OwnerPersonId') IS NULL
    ALTER TABLE app.GovernanceReport ADD OwnerPersonId INT NULL
        CONSTRAINT FK_GovernanceReport_OwnerPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.Supplier', N'ContactPersonId') IS NULL
    ALTER TABLE app.Supplier ADD ContactPersonId INT NULL
        CONSTRAINT FK_Supplier_ContactPerson REFERENCES app.Person (PersonId);
-- Who a printed name is, for display only: ApproverUserId alone says who may approve.
IF COL_LENGTH(N'app.GovernanceReportApproval', N'PersonId') IS NULL
    ALTER TABLE app.GovernanceReportApproval ADD PersonId INT NULL
        CONSTRAINT FK_GovernanceReportApproval_Person REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.GovernanceReportDistribution', N'PersonId') IS NULL
    ALTER TABLE app.GovernanceReportDistribution ADD PersonId INT NULL
        CONSTRAINT FK_GovernanceReportDistribution_Person REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.FollowOnAction', N'OwnerPersonId') IS NULL
    ALTER TABLE app.FollowOnAction ADD OwnerPersonId INT NULL
        CONSTRAINT FK_FollowOnAction_OwnerPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.Lesson', N'ActionOwnerPersonId') IS NULL
    ALTER TABLE app.Lesson ADD ActionOwnerPersonId INT NULL
        CONSTRAINT FK_Lesson_ActionOwnerPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.Lesson', N'LoggedByPersonId') IS NULL
    ALTER TABLE app.Lesson ADD LoggedByPersonId INT NULL
        CONSTRAINT FK_Lesson_LoggedByPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.ParkingLotItem', N'OwnerPersonId') IS NULL
    ALTER TABLE app.ParkingLotItem ADD OwnerPersonId INT NULL
        CONSTRAINT FK_ParkingLotItem_OwnerPerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.MeetingActionItem', N'AssigneePersonId') IS NULL
    ALTER TABLE app.MeetingActionItem ADD AssigneePersonId INT NULL
        CONSTRAINT FK_MeetingActionItem_AssigneePerson REFERENCES app.Person (PersonId);
IF COL_LENGTH(N'app.MeetingParticipant', N'GuestPersonId') IS NULL
    ALTER TABLE app.MeetingParticipant ADD GuestPersonId INT NULL
        CONSTRAINT FK_MeetingParticipant_GuestPerson REFERENCES app.Person (PersonId);
GO
-- A rename, a removal and a merge find a person's rows without scanning under locks.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RiskIssue_RaisedByPersonId' AND object_id = OBJECT_ID(N'app.RiskIssue'))
    CREATE INDEX IX_RiskIssue_RaisedByPersonId ON app.RiskIssue (RaisedByPersonId) WHERE RaisedByPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RiskIssue_ReportAuthorPersonId' AND object_id = OBJECT_ID(N'app.RiskIssue'))
    CREATE INDEX IX_RiskIssue_ReportAuthorPersonId ON app.RiskIssue (ReportAuthorPersonId) WHERE ReportAuthorPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RiskIssue_ApprovedByPersonId' AND object_id = OBJECT_ID(N'app.RiskIssue'))
    CREATE INDEX IX_RiskIssue_ApprovedByPersonId ON app.RiskIssue (ApprovedByPersonId) WHERE ApprovedByPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReport_OwnerPersonId' AND object_id = OBJECT_ID(N'app.GovernanceReport'))
    CREATE INDEX IX_GovernanceReport_OwnerPersonId ON app.GovernanceReport (OwnerPersonId) WHERE OwnerPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReportApproval_PersonId' AND object_id = OBJECT_ID(N'app.GovernanceReportApproval'))
    CREATE INDEX IX_GovernanceReportApproval_PersonId ON app.GovernanceReportApproval (PersonId) WHERE PersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReportDistribution_PersonId' AND object_id = OBJECT_ID(N'app.GovernanceReportDistribution'))
    CREATE INDEX IX_GovernanceReportDistribution_PersonId ON app.GovernanceReportDistribution (PersonId) WHERE PersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Supplier_ContactPersonId' AND object_id = OBJECT_ID(N'app.Supplier'))
    CREATE INDEX IX_Supplier_ContactPersonId ON app.Supplier (ContactPersonId) WHERE ContactPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FollowOnAction_OwnerPersonId' AND object_id = OBJECT_ID(N'app.FollowOnAction'))
    CREATE INDEX IX_FollowOnAction_OwnerPersonId ON app.FollowOnAction (OwnerPersonId) WHERE OwnerPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Lesson_ActionOwnerPersonId' AND object_id = OBJECT_ID(N'app.Lesson'))
    CREATE INDEX IX_Lesson_ActionOwnerPersonId ON app.Lesson (ActionOwnerPersonId) WHERE ActionOwnerPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Lesson_LoggedByPersonId' AND object_id = OBJECT_ID(N'app.Lesson'))
    CREATE INDEX IX_Lesson_LoggedByPersonId ON app.Lesson (LoggedByPersonId) WHERE LoggedByPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ParkingLotItem_OwnerPersonId' AND object_id = OBJECT_ID(N'app.ParkingLotItem'))
    CREATE INDEX IX_ParkingLotItem_OwnerPersonId ON app.ParkingLotItem (OwnerPersonId) WHERE OwnerPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_MeetingActionItem_AssigneePersonId' AND object_id = OBJECT_ID(N'app.MeetingActionItem'))
    CREATE INDEX IX_MeetingActionItem_AssigneePersonId ON app.MeetingActionItem (AssigneePersonId) WHERE AssigneePersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_MeetingParticipant_GuestPersonId' AND object_id = OBJECT_ID(N'app.MeetingParticipant'))
    CREATE INDEX IX_MeetingParticipant_GuestPersonId ON app.MeetingParticipant (GuestPersonId) WHERE GuestPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DailyActivity_RequesterPersonId' AND object_id = OBJECT_ID(N'app.DailyActivity'))
    CREATE INDEX IX_DailyActivity_RequesterPersonId ON app.DailyActivity (RequesterPersonId) WHERE RequesterPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_QuestionAnswer_AssignedToPersonId' AND object_id = OBJECT_ID(N'app.QuestionAnswer'))
    CREATE INDEX IX_QuestionAnswer_AssignedToPersonId ON app.QuestionAnswer (AssignedToPersonId) WHERE AssignedToPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Note_OwnerPersonId' AND object_id = OBJECT_ID(N'app.Note'))
    CREATE INDEX IX_Note_OwnerPersonId ON app.Note (OwnerPersonId) WHERE OwnerPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Project_ProjectManagerPersonId' AND object_id = OBJECT_ID(N'app.Project'))
    CREATE INDEX IX_Project_ProjectManagerPersonId ON app.Project (ProjectManagerPersonId) WHERE ProjectManagerPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Project_BusinessAnalystPersonId' AND object_id = OBJECT_ID(N'app.Project'))
    CREATE INDEX IX_Project_BusinessAnalystPersonId ON app.Project (BusinessAnalystPersonId) WHERE BusinessAnalystPersonId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Project_ProjectSponsorPersonId' AND object_id = OBJECT_ID(N'app.Project'))
    CREATE INDEX IX_Project_ProjectSponsorPersonId ON app.Project (ProjectSponsorPersonId) WHERE ProjectSponsorPersonId IS NOT NULL;
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Note_OneOwner' AND parent_object_id = OBJECT_ID(N'app.Note'))
    ALTER TABLE app.Note DROP CONSTRAINT CK_Note_OneOwner;
GO
UPDATE n SET OwnerName = LEFT(p.DisplayName, 120)
FROM app.Note AS n
JOIN app.Person AS p ON p.PersonId = n.OwnerPersonId
WHERE n.OwnerName IS NULL;
GO
