-- 134_pmo_unify_person_columns.sql — every place that names a person can point at app.Person
-- (ADR-0083), and personal days off belong to a person rather than an account (ADR-0090).
--   1. app.ProjectAssignee.PersonId and app.Stakeholder.PersonId, linked from what is certain:
--      the account first, then an email held by one person, then an exact name. Anything
--      ambiguous is left unlinked for a person to resolve on the people screen; the counts are
--      printed. A project holds at most one live stakeholder row per person.
--   2. The 046 pattern for the free-text registers: a nullable …PersonId beside the text, which
--      stays as the fallback for someone outside the directory, and a table-level CHECK that at
--      most one of the two is set. Existing text is left exactly as it was typed.
--   3. app.ParkingLotItem: the stakeholder and the typed owner become one-of. Rows holding both keep
--      the stakeholder; the typed owner is cleared and kept in the audit log.
--   4. app.MeetingActionFollowUp.AssignedToStakeholderId gains its foreign key. No proc hard
--      deletes a stakeholder, so it refuses nothing the procs allow.
--   5. app.KeyDeliverableAssignee gains AllocationPct and PlannedHours, one person's share.
--   6. app.NonWorkingDay.PersonId: a vacation day or a day off is a person's, whether or not that
--      person signs in. Several people away on one date is ordinary; one person keeps one mark a
--      day. Statutory holidays belong to nobody and stay the only kind the work calendar reads.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. Project members and stakeholders
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.ProjectAssignee', N'PersonId') IS NULL
    ALTER TABLE app.ProjectAssignee
        ADD PersonId INT NULL CONSTRAINT FK_ProjectAssignee_Person REFERENCES app.Person (PersonId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProjectAssignee_Person' AND object_id = OBJECT_ID(N'app.ProjectAssignee'))
    CREATE INDEX IX_ProjectAssignee_Person ON app.ProjectAssignee (PersonId, ProjectId)
        WHERE IsDeleted = 0 AND PersonId IS NOT NULL;
GO

IF COL_LENGTH(N'app.Stakeholder', N'PersonId') IS NULL
    ALTER TABLE app.Stakeholder
        ADD PersonId INT NULL CONSTRAINT FK_Stakeholder_Person REFERENCES app.Person (PersonId);
GO

UPDATE pa SET PersonId = p.PersonId
FROM app.ProjectAssignee AS pa
JOIN app.Person AS p ON p.UserId = pa.UserId AND p.IsDeleted = 0
WHERE pa.PersonId IS NULL AND pa.UserId IS NOT NULL;
GO

-- A person made here is recorded as made by whoever made the record it comes from, else by the
-- first live account.
DECLARE @FallbackCreator INT = COALESCE((SELECT MIN(UserId) FROM auth.[User] WHERE IsDeleted = 0),
                                        (SELECT MIN(UserId) FROM auth.[User]));

IF OBJECT_ID(N'tempdb..#StakeholderKey') IS NOT NULL DROP TABLE #StakeholderKey;
SELECT s.StakeholderId, s.ProjectId,
       NULLIF(LTRIM(RTRIM(s.EmailAddress)), N'') AS Email,
       LEFT(LTRIM(RTRIM(CONCAT(LTRIM(RTRIM(s.FirstName)), N' ', LTRIM(RTRIM(ISNULL(s.LastName, N'')))))), 200) AS FullName
INTO #StakeholderKey
FROM app.Stakeholder AS s
WHERE s.IsDeleted = 0 AND s.PersonId IS NULL;

-- An email or a name that two live stakeholders of one project share identifies neither of them.
DELETE k FROM #StakeholderKey AS k
WHERE EXISTS (SELECT 1 FROM #StakeholderKey AS o
              WHERE o.ProjectId = k.ProjectId AND o.StakeholderId <> k.StakeholderId
                AND (o.Email = k.Email OR (k.Email IS NULL AND o.Email IS NULL AND o.FullName = k.FullName)));

-- People for emails no one holds yet, when every stakeholder with that email has the same name.
INSERT INTO app.Person (DisplayName, Email, CreatedBy)
SELECT MIN(k.FullName), k.Email, COALESCE(MIN(u.UserId), @FallbackCreator)
FROM #StakeholderKey AS k
JOIN app.Stakeholder AS s ON s.StakeholderId = k.StakeholderId
LEFT JOIN auth.[User] AS u ON u.UserId = s.CreatedBy
WHERE k.Email IS NOT NULL AND LEN(k.FullName) > 0
  AND NOT EXISTS (SELECT 1 FROM app.Person AS p WHERE p.IsDeleted = 0 AND p.Email = k.Email)
GROUP BY k.Email
HAVING COUNT(DISTINCT k.FullName) = 1;

UPDATE s SET PersonId = p.PersonId
FROM app.Stakeholder AS s
JOIN #StakeholderKey AS k ON k.StakeholderId = s.StakeholderId
JOIN app.Person AS p ON p.IsDeleted = 0 AND p.Email = k.Email
WHERE s.PersonId IS NULL
  AND NOT EXISTS (SELECT 1 FROM app.Stakeholder AS o
                  WHERE o.ProjectId = s.ProjectId AND o.IsDeleted = 0 AND o.PersonId = p.PersonId);

-- No email: the exact name of a member of the same project, else of exactly one person.
UPDATE s SET PersonId = m.PersonId
FROM app.Stakeholder AS s
JOIN #StakeholderKey AS k ON k.StakeholderId = s.StakeholderId
CROSS APPLY (SELECT MIN(pa.PersonId) AS PersonId, COUNT(DISTINCT pa.PersonId) AS Matches
             FROM app.ProjectAssignee AS pa
             WHERE pa.ProjectId = s.ProjectId AND pa.IsDeleted = 0 AND pa.PersonId IS NOT NULL
               AND LTRIM(RTRIM(pa.PersonName)) = k.FullName) AS m
WHERE s.PersonId IS NULL AND k.Email IS NULL AND m.Matches = 1
  AND NOT EXISTS (SELECT 1 FROM app.Stakeholder AS o
                  WHERE o.ProjectId = s.ProjectId AND o.IsDeleted = 0 AND o.PersonId = m.PersonId);

UPDATE s SET PersonId = m.PersonId
FROM app.Stakeholder AS s
JOIN #StakeholderKey AS k ON k.StakeholderId = s.StakeholderId
CROSS APPLY (SELECT MIN(p.PersonId) AS PersonId, COUNT(*) AS Matches
             FROM app.Person AS p
             WHERE p.IsDeleted = 0 AND p.DisplayName = k.FullName) AS m
WHERE s.PersonId IS NULL AND k.Email IS NULL AND m.Matches = 1
  AND NOT EXISTS (SELECT 1 FROM app.Stakeholder AS o
                  WHERE o.ProjectId = s.ProjectId AND o.IsDeleted = 0 AND o.PersonId = m.PersonId);

-- A name no one holds yet becomes one person, wherever it appears.
INSERT INTO app.Person (DisplayName, CreatedBy)
SELECT k.FullName, COALESCE(MIN(u.UserId), @FallbackCreator)
FROM #StakeholderKey AS k
JOIN app.Stakeholder AS s ON s.StakeholderId = k.StakeholderId AND s.PersonId IS NULL
LEFT JOIN auth.[User] AS u ON u.UserId = s.CreatedBy
WHERE k.Email IS NULL AND LEN(k.FullName) > 0
  AND NOT EXISTS (SELECT 1 FROM app.Person AS p WHERE p.IsDeleted = 0 AND p.DisplayName = k.FullName)
GROUP BY k.FullName;

UPDATE s SET PersonId = m.PersonId
FROM app.Stakeholder AS s
JOIN #StakeholderKey AS k ON k.StakeholderId = s.StakeholderId
CROSS APPLY (SELECT MIN(p.PersonId) AS PersonId, COUNT(*) AS Matches
             FROM app.Person AS p
             WHERE p.IsDeleted = 0 AND p.DisplayName = k.FullName) AS m
WHERE s.PersonId IS NULL AND k.Email IS NULL AND m.Matches = 1
  AND NOT EXISTS (SELECT 1 FROM app.Stakeholder AS o
                  WHERE o.ProjectId = s.ProjectId AND o.IsDeleted = 0 AND o.PersonId = m.PersonId);

DROP TABLE #StakeholderKey;
GO

DECLARE @FallbackCreator INT = COALESCE((SELECT MIN(UserId) FROM auth.[User] WHERE IsDeleted = 0),
                                        (SELECT MIN(UserId) FROM auth.[User]));

-- Members with no account: a linked stakeholder of the same project by exact name, else exactly
-- one person by exact name, else a new person for that name.
UPDATE pa SET PersonId = m.PersonId
FROM app.ProjectAssignee AS pa
CROSS APPLY (SELECT MIN(s.PersonId) AS PersonId, COUNT(DISTINCT s.PersonId) AS Matches
             FROM app.Stakeholder AS s
             WHERE s.ProjectId = pa.ProjectId AND s.IsDeleted = 0 AND s.PersonId IS NOT NULL
               AND LTRIM(RTRIM(CONCAT(LTRIM(RTRIM(s.FirstName)), N' ', LTRIM(RTRIM(ISNULL(s.LastName, N''))))))
                   = LTRIM(RTRIM(pa.PersonName))) AS m
WHERE pa.PersonId IS NULL AND pa.UserId IS NULL AND pa.IsDeleted = 0 AND m.Matches = 1;

INSERT INTO app.Person (DisplayName, CreatedBy)
SELECT LEFT(LTRIM(RTRIM(pa.PersonName)), 200), COALESCE(MIN(u.UserId), @FallbackCreator)
FROM app.ProjectAssignee AS pa
LEFT JOIN auth.[User] AS u ON u.UserId = pa.CreatedBy
WHERE pa.PersonId IS NULL AND pa.UserId IS NULL AND pa.IsDeleted = 0
  AND LEN(LTRIM(RTRIM(pa.PersonName))) > 0
  AND NOT EXISTS (SELECT 1 FROM app.Person AS p
                  WHERE p.IsDeleted = 0 AND p.DisplayName = LEFT(LTRIM(RTRIM(pa.PersonName)), 200))
GROUP BY LEFT(LTRIM(RTRIM(pa.PersonName)), 200);

UPDATE pa SET PersonId = m.PersonId
FROM app.ProjectAssignee AS pa
CROSS APPLY (SELECT MIN(p.PersonId) AS PersonId, COUNT(*) AS Matches
             FROM app.Person AS p
             WHERE p.IsDeleted = 0 AND p.DisplayName = LEFT(LTRIM(RTRIM(pa.PersonName)), 200)) AS m
WHERE pa.PersonId IS NULL AND pa.UserId IS NULL AND pa.IsDeleted = 0 AND m.Matches = 1;
GO

-- Never two live stakeholder rows for one person in one project: should anything above have
-- produced that, those rows are left unlinked rather than one of them chosen.
UPDATE s SET PersonId = NULL
FROM app.Stakeholder AS s
WHERE s.IsDeleted = 0 AND s.PersonId IS NOT NULL
  AND EXISTS (SELECT 1 FROM app.Stakeholder AS o
              WHERE o.ProjectId = s.ProjectId AND o.PersonId = s.PersonId
                AND o.IsDeleted = 0 AND o.StakeholderId <> s.StakeholderId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Stakeholder_Project_Person' AND object_id = OBJECT_ID(N'app.Stakeholder'))
    CREATE UNIQUE INDEX UX_Stakeholder_Project_Person ON app.Stakeholder (ProjectId, PersonId)
        WHERE IsDeleted = 0 AND PersonId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Stakeholder_Person' AND object_id = OBJECT_ID(N'app.Stakeholder'))
    CREATE INDEX IX_Stakeholder_Person ON app.Stakeholder (PersonId)
        INCLUDE (ProjectId)
        WHERE IsDeleted = 0 AND PersonId IS NOT NULL;
GO

DECLARE @UnlinkedStakeholders INT =
    (SELECT COUNT(*) FROM app.Stakeholder WHERE IsDeleted = 0 AND PersonId IS NULL);
DECLARE @UnlinkedMembers INT =
    (SELECT COUNT(*) FROM app.ProjectAssignee WHERE IsDeleted = 0 AND PersonId IS NULL);
PRINT CONCAT(N'131: left unlinked for a person to resolve: stakeholders ', @UnlinkedStakeholders,
             N', project members ', @UnlinkedMembers);
GO

-- ---------------------------------------------------------------------------
-- 2. Free-text registers: a person, or the typed name, never both
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.Project', N'ProjectManagerPersonId') IS NULL
    ALTER TABLE app.Project
        ADD ProjectManagerPersonId INT NULL CONSTRAINT FK_Project_ProjectManagerPerson REFERENCES app.Person (PersonId);
GO
IF COL_LENGTH(N'app.Project', N'BusinessAnalystPersonId') IS NULL
    ALTER TABLE app.Project
        ADD BusinessAnalystPersonId INT NULL CONSTRAINT FK_Project_BusinessAnalystPerson REFERENCES app.Person (PersonId);
GO
IF COL_LENGTH(N'app.Project', N'ProjectSponsorPersonId') IS NULL
    ALTER TABLE app.Project
        ADD ProjectSponsorPersonId INT NULL CONSTRAINT FK_Project_ProjectSponsorPerson REFERENCES app.Person (PersonId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Project_ProjectManagerOne')
    ALTER TABLE app.Project ADD CONSTRAINT CK_Project_ProjectManagerOne
        CHECK ([ProjectManagerPersonId] IS NULL OR [ProjectManager] IS NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Project_BusinessAnalystOne')
    ALTER TABLE app.Project ADD CONSTRAINT CK_Project_BusinessAnalystOne
        CHECK ([BusinessAnalystPersonId] IS NULL OR [BusinessAnalyst] IS NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Project_ProjectSponsorOne')
    ALTER TABLE app.Project ADD CONSTRAINT CK_Project_ProjectSponsorOne
        CHECK ([ProjectSponsorPersonId] IS NULL OR [ProjectSponsor] IS NULL);
GO

IF COL_LENGTH(N'app.RiskIssue', N'OwnerPersonId') IS NULL
    ALTER TABLE app.RiskIssue
        ADD OwnerPersonId INT NULL CONSTRAINT FK_RiskIssue_OwnerPerson REFERENCES app.Person (PersonId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_RiskIssue_OneOwner')
    ALTER TABLE app.RiskIssue ADD CONSTRAINT CK_RiskIssue_OneOwner
        CHECK ([OwnerPersonId] IS NULL OR [Owner] IS NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RiskIssue_OwnerPerson' AND object_id = OBJECT_ID(N'app.RiskIssue'))
    CREATE INDEX IX_RiskIssue_OwnerPerson ON app.RiskIssue (OwnerPersonId)
        WHERE IsDeleted = 0 AND OwnerPersonId IS NOT NULL;
GO

IF COL_LENGTH(N'app.DailyActivity', N'AssignedToPersonId') IS NULL
    ALTER TABLE app.DailyActivity
        ADD AssignedToPersonId INT NULL CONSTRAINT FK_DailyActivity_AssignedToPerson REFERENCES app.Person (PersonId);
GO
IF COL_LENGTH(N'app.DailyActivity', N'RequesterPersonId') IS NULL
    ALTER TABLE app.DailyActivity
        ADD RequesterPersonId INT NULL CONSTRAINT FK_DailyActivity_RequesterPerson REFERENCES app.Person (PersonId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_DailyActivity_OneAssignee')
    ALTER TABLE app.DailyActivity ADD CONSTRAINT CK_DailyActivity_OneAssignee
        CHECK ([AssignedToPersonId] IS NULL OR [AssignedTo] IS NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_DailyActivity_OneRequester')
    ALTER TABLE app.DailyActivity ADD CONSTRAINT CK_DailyActivity_OneRequester
        CHECK ([RequesterPersonId] IS NULL OR [Requester] IS NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DailyActivity_AssignedToPerson' AND object_id = OBJECT_ID(N'app.DailyActivity'))
    CREATE INDEX IX_DailyActivity_AssignedToPerson ON app.DailyActivity (AssignedToPersonId, ActivityDate)
        INCLUDE (ProjectId, TimeSpent)
        WHERE IsDeleted = 0 AND AssignedToPersonId IS NOT NULL;
GO

IF COL_LENGTH(N'app.TodoItem', N'AssigneePersonId') IS NULL
    ALTER TABLE app.TodoItem
        ADD AssigneePersonId INT NULL CONSTRAINT FK_TodoItem_AssigneePerson REFERENCES app.Person (PersonId);
GO
-- A to-do keeps its person's name as text beside the link (migration 114), so it has no one-of rule.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_TodoItem_OneAssignee')
    ALTER TABLE app.TodoItem DROP CONSTRAINT CK_TodoItem_OneAssignee;
GO

IF COL_LENGTH(N'app.QuestionAnswer', N'AssignedToPersonId') IS NULL
    ALTER TABLE app.QuestionAnswer
        ADD AssignedToPersonId INT NULL CONSTRAINT FK_QuestionAnswer_AssignedToPerson REFERENCES app.Person (PersonId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_QuestionAnswer_OneAssignee')
    ALTER TABLE app.QuestionAnswer ADD CONSTRAINT CK_QuestionAnswer_OneAssignee
        CHECK ([AssignedToPersonId] IS NULL OR [AssignedTo] IS NULL);
GO

IF COL_LENGTH(N'app.Note', N'OwnerPersonId') IS NULL
    ALTER TABLE app.Note
        ADD OwnerPersonId INT NULL CONSTRAINT FK_Note_OwnerPerson REFERENCES app.Person (PersonId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Note_OneOwner')
    ALTER TABLE app.Note ADD CONSTRAINT CK_Note_OneOwner
        CHECK ([OwnerPersonId] IS NULL OR [OwnerName] IS NULL);
GO

-- ---------------------------------------------------------------------------
-- 3. Parking lot: the stakeholder or the typed owner
-- ---------------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_ParkingLotItem_OneOwner')
BEGIN
    DECLARE @Both TABLE (ParkingLotItemId INT PRIMARY KEY, ProjectId INT NOT NULL, [Owner] NVARCHAR(255) NULL);

    UPDATE app.ParkingLotItem
    SET [Owner] = NULL
    OUTPUT deleted.ParkingLotItemId, deleted.ProjectId, deleted.[Owner]
    INTO @Both (ParkingLotItemId, ProjectId, [Owner])
    WHERE StakeholderId IS NOT NULL AND [Owner] IS NOT NULL;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT NULL, N'Update', N'app.ParkingLotItem', CAST(b.ParkingLotItemId AS NVARCHAR(64)), b.ProjectId,
           CONCAT(N'Parking lot item #', b.ParkingLotItemId),
           (SELECT b.[Owner] AS [Owner] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           N'{"Owner":null}'
    FROM @Both AS b;

    DECLARE @Cleared INT = (SELECT COUNT(*) FROM @Both);
    PRINT CONCAT(N'131: parking lot items that named both a stakeholder and an owner, owner cleared: ', @Cleared);

    ALTER TABLE app.ParkingLotItem WITH CHECK ADD CONSTRAINT CK_ParkingLotItem_OneOwner
        CHECK ([StakeholderId] IS NULL OR [Owner] IS NULL);
END;
GO

-- ---------------------------------------------------------------------------
-- 4. Follow-ups point at a real stakeholder
-- ---------------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_MeetingActionFollowUp_Stakeholder')
BEGIN
    IF EXISTS (SELECT 1 FROM app.MeetingActionFollowUp AS f
               WHERE f.AssignedToStakeholderId IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM app.Stakeholder AS s WHERE s.StakeholderId = f.AssignedToStakeholderId))
        ALTER TABLE app.MeetingActionFollowUp WITH NOCHECK ADD CONSTRAINT FK_MeetingActionFollowUp_Stakeholder
            FOREIGN KEY (AssignedToStakeholderId) REFERENCES app.Stakeholder (StakeholderId);
    ELSE
        ALTER TABLE app.MeetingActionFollowUp WITH CHECK ADD CONSTRAINT FK_MeetingActionFollowUp_Stakeholder
            FOREIGN KEY (AssignedToStakeholderId) REFERENCES app.Stakeholder (StakeholderId);
END;
GO

-- ---------------------------------------------------------------------------
-- 5. One person's share of a deliverable
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.KeyDeliverableAssignee', N'AllocationPct') IS NULL
    ALTER TABLE app.KeyDeliverableAssignee ADD AllocationPct DECIMAL(5, 2) NULL;
GO
IF COL_LENGTH(N'app.KeyDeliverableAssignee', N'PlannedHours') IS NULL
    ALTER TABLE app.KeyDeliverableAssignee ADD PlannedHours DECIMAL(7, 2) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_KeyDeliverableAssignee_AllocationPct')
    ALTER TABLE app.KeyDeliverableAssignee ADD CONSTRAINT CK_KeyDeliverableAssignee_AllocationPct
        CHECK (AllocationPct IS NULL OR AllocationPct BETWEEN 0 AND 100);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_KeyDeliverableAssignee_PlannedHours')
    ALTER TABLE app.KeyDeliverableAssignee ADD CONSTRAINT CK_KeyDeliverableAssignee_PlannedHours
        CHECK (PlannedHours IS NULL OR PlannedHours >= 0);
GO

-- ---------------------------------------------------------------------------
-- 6. Personal days off belong to a person
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.NonWorkingDay', N'PersonId') IS NULL
    ALTER TABLE app.NonWorkingDay
        ADD PersonId INT NULL CONSTRAINT FK_NonWorkingDay_Person REFERENCES app.Person (PersonId);
GO

-- One's own days keep the account and a person's days the person; CK_NonWorkingDay_Scope from
-- migration 114 holds that rule, so nothing here moves an own day onto a person.

-- A statutory holiday is the row with no owner of either kind; one per date.
IF EXISTS (SELECT 1 FROM sys.indexes
           WHERE name = N'UX_NonWorkingDay_Holiday_Date' AND object_id = OBJECT_ID(N'app.NonWorkingDay')
             AND filter_definition NOT LIKE N'%PersonId%')
    DROP INDEX UX_NonWorkingDay_Holiday_Date ON app.NonWorkingDay;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_Holiday_Date' AND object_id = OBJECT_ID(N'app.NonWorkingDay'))
    CREATE UNIQUE INDEX UX_NonWorkingDay_Holiday_Date ON app.NonWorkingDay ([Date])
        WHERE IsDeleted = 0 AND UserId IS NULL AND PersonId IS NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_Person_Date' AND object_id = OBJECT_ID(N'app.NonWorkingDay'))
    CREATE UNIQUE INDEX UX_NonWorkingDay_Person_Date ON app.NonWorkingDay (PersonId, [Date])
        WHERE IsDeleted = 0 AND PersonId IS NOT NULL;
GO
