-- usp_Stakeholder_Create — insert one app.Stakeholder row; audits in-transaction; returns the new row.
-- Actor project-scope: @ActorUserId must be an assignee of @ProjectId (FORBIDDEN_ROW 50003).
-- Admin bypass: an Admin actor (role read from auth.User) skips the project-scope check (same pattern as Q&A procs).
-- Dropdown values (ADR-0022): CommunicationPreference, EngagementLevel, CommunicationPurpose and
--   CommunicationFrequency must be live options of their lists (VALIDATION 50004),
--   and are stored as listed.
-- Entity app.Stakeholder (source: tblStakeholders). Module: stakeholders (#6).
-- A stakeholder row is one person's membership of the project (ADR-0083). @PersonId names that
--   person; without it the row joins the person who holds its email, or a new person is made from
--   its name and email. A person has at most one live stakeholder row per project: named
--   explicitly, a second one is DUPLICATE 50005; matched by email, the row is left unlinked.
-- With no @PersonId and no email, the name of someone on the project's team is refused
-- (DUPLICATE 50005): they are picked from the list, never matched by name.
-- @PersonId must be someone the actor sees in the directory, and an email held by another person
-- is refused (DUPLICATE 50005), so nothing is linked or overwritten by a mismatch.
-- Power, Interest and Stance (migration 066) place the row on the stakeholder matrix: 0 to 100,
--   and one of the five stances (VALIDATION 50004). NULL leaves it unplaced or unset.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Stakeholder_Create
    @ProjectId INT,
    @FirstName NVARCHAR(255),
    @LastName NVARCHAR(255) = NULL,
    @DepartmentOrganization NVARCHAR(255) = NULL,
    @ProjectRole NVARCHAR(255) = NULL,
    @RoleDescription NVARCHAR(255) = NULL,
    @PhoneNumber NVARCHAR(255) = NULL,
    @PhoneExt NVARCHAR(255) = NULL,
    @Mobile NVARCHAR(255) = NULL,
    @EmailAddress NVARCHAR(255) = NULL,
    @PhysicalLocation NVARCHAR(255) = NULL,
    @OrgTitle NVARCHAR(255) = NULL,
    @CommunicationPreference NVARCHAR(255) = NULL,
    @EngagementLevel NVARCHAR(255) = NULL,
    @CommunicationPurpose NVARCHAR(50) = NULL,
    @KeyMessageStrategy NVARCHAR(MAX) = NULL,
    @CommunicationFrequency NVARCHAR(50) = NULL,
    @AdditionalNotes NVARCHAR(MAX) = NULL,
    @Power INT = NULL,
    @Interest INT = NULL,
    @Stance NVARCHAR(20) = NULL,
    @ActorUserId INT,
    @PersonId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Power NOT BETWEEN 0 AND 100 OR @Interest NOT BETWEEN 0 AND 100
        THROW 50004, N'VALIDATION:Power and Interest are 0 to 100', 1;
    IF @Stance COLLATE Latin1_General_BIN2 NOT IN (N'Champion', N'Supporter', N'Neutral', N'Critic', N'Blocker')
        THROW 50004, N'VALIDATION:Stance is not a known stance', 1;

    IF @ProjectId IS NULL
        THROW 50004, N'VALIDATION:ProjectId is required', 1;
    IF @FirstName IS NULL OR LTRIM(RTRIM(@FirstName)) = N''
        THROW 50004, N'VALIDATION:FirstName is required', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'stakeholders:create', @AllowProjectless = 0;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'stakeholder.communication-preference', @Label = @CommunicationPreference OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'stakeholder.engagement-level', @Label = @EngagementLevel OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'stakeholder.communication-purpose', @Label = @CommunicationPurpose OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'stakeholder.communication-frequency', @Label = @CommunicationFrequency OUTPUT;

    SET @EmailAddress = NULLIF(LTRIM(RTRIM(@EmailAddress)), N'');

    BEGIN TRAN;

    DECLARE @Email NVARCHAR(320) = NULLIF(LTRIM(RTRIM(@EmailAddress)), N'');
    IF @PersonId IS NOT NULL
    BEGIN
        DECLARE @ActorRole NVARCHAR(50);
        EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
        IF NOT EXISTS (SELECT 1 FROM dbo.ufn_Person_Directory(@ActorRole, @ActorUserId) WHERE PersonId = @PersonId)
            THROW 50004, N'VALIDATION:Choose someone from the people directory', 1;
        IF @Email IS NOT NULL AND EXISTS (SELECT 1 FROM app.Person WITH (UPDLOCK, HOLDLOCK)
                                          WHERE Email = @Email AND IsDeleted = 0 AND PersonId <> @PersonId)
            THROW 50005, N'DUPLICATE:EMAIL_OF_ANOTHER_PERSON', 1;
        IF EXISTS (SELECT 1 FROM app.Stakeholder WITH (UPDLOCK, HOLDLOCK)
                   WHERE ProjectId = @ProjectId AND PersonId = @PersonId AND IsDeleted = 0)
            THROW 50005, N'DUPLICATE:ALREADY_STAKEHOLDER', 1;
    END
    ELSE
    BEGIN
        DECLARE @Matched INT = NULL;
        DECLARE @NewName NVARCHAR(200) = NULL;
        IF @Email IS NULL
        BEGIN
            DECLARE @Typed NVARCHAR(511) =
                LTRIM(RTRIM(CONCAT(LTRIM(RTRIM(@FirstName)), N' ', LTRIM(RTRIM(ISNULL(@LastName, N''))))));
            DECLARE @Namesake INT =
                (SELECT TOP (1) t.PersonId FROM dbo.ufn_Project_TeamPeople(@ProjectId) AS t
                 WHERE @Typed IN (LTRIM(RTRIM(t.DisplayName)), LTRIM(RTRIM(t.PersonName)))
                 ORDER BY t.PersonId);
            IF @Namesake IS NOT NULL
            BEGIN
                DECLARE @Actor NVARCHAR(50);
                EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @Actor OUTPUT;
                IF EXISTS (SELECT 1 FROM app.Stakeholder
                           WHERE ProjectId = @ProjectId AND PersonId = @Namesake AND IsDeleted = 0)
                   AND EXISTS (SELECT 1 FROM dbo.ufn_Permission_CanRead(@Actor, @ActorUserId, @ProjectId, N'stakeholders')
                               WHERE CanRead = 1)
                    THROW 50005, N'DUPLICATE:ALREADY_STAKEHOLDER', 1;
                THROW 50005, N'DUPLICATE:ON_PROJECT_TEAM', 1;
            END;
        END;
        IF @Email IS NULL
        BEGIN
            -- One visible person of the name is them; two are refused so the user picks.
            DECLARE @ByName INT, @Name NVARCHAR(MAX) = @Typed;
            EXEC internal.usp_Person_AssertPick @PersonId = @ByName OUTPUT, @Text = @Name OUTPUT,
                 @ActorUserId = @ActorUserId, @KeepText = 1;
            IF @ByName IS NOT NULL
               AND EXISTS (SELECT 1 FROM app.Stakeholder WITH (UPDLOCK, HOLDLOCK)
                           WHERE ProjectId = @ProjectId AND PersonId = @ByName AND IsDeleted = 0)
                THROW 50005, N'DUPLICATE:ALREADY_STAKEHOLDER', 1;
            SET @Matched = @ByName;
        END;
        IF @Email IS NOT NULL
            SELECT @Matched = PersonId FROM app.Person WITH (UPDLOCK, HOLDLOCK)
            WHERE Email = @Email AND IsDeleted = 0;
        IF @Matched IS NOT NULL
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM app.Stakeholder WITH (UPDLOCK, HOLDLOCK)
                           WHERE ProjectId = @ProjectId AND PersonId = @Matched AND IsDeleted = 0)
                SET @PersonId = @Matched;
        END
        ELSE
        BEGIN
            SET @NewName = LEFT(LTRIM(RTRIM(CONCAT(LTRIM(RTRIM(@FirstName)), N' ', LTRIM(RTRIM(ISNULL(@LastName, N'')))))), 200);
            DECLARE @NewPerson TABLE (PersonId INT NOT NULL, DisplayName NVARCHAR(200) NOT NULL);
            INSERT INTO app.Person (DisplayName, Email, CreatedBy)
            OUTPUT inserted.PersonId, inserted.DisplayName INTO @NewPerson
            VALUES (LEFT(LTRIM(RTRIM(CONCAT(LTRIM(RTRIM(@FirstName)), N' ', LTRIM(RTRIM(ISNULL(@LastName, N'')))))), 200),
                    @Email, @ActorUserId);
            SELECT @PersonId = PersonId FROM @NewPerson;
            INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
            SELECT @ActorUserId, @ProjectId, N'Create', N'app.Person', CAST(n.PersonId AS NVARCHAR(64)), n.DisplayName,
                   (SELECT n.PersonId, n.DisplayName, @Email AS Email FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
            FROM @NewPerson AS n;
        END;
    END;

    INSERT INTO app.Stakeholder ([ProjectId], [FirstName], [LastName], [DepartmentOrganization], [ProjectRole], [RoleDescription], [PhoneNumber], [PhoneExt], [Mobile], [EmailAddress], [PhysicalLocation], [OrgTitle], [CommunicationPreference], [EngagementLevel], [CommunicationPurpose], [KeyMessageStrategy], [CommunicationFrequency], [AdditionalNotes], [Power], [Interest], [Stance], PersonId, CreatedBy)
    VALUES (@ProjectId, @FirstName, @LastName, @DepartmentOrganization, @ProjectRole, @RoleDescription, @PhoneNumber, @PhoneExt, @Mobile, @EmailAddress, @PhysicalLocation, @OrgTitle, @CommunicationPreference, @EngagementLevel, @CommunicationPurpose, @KeyMessageStrategy, @CommunicationFrequency, @AdditionalNotes, @Power, @Interest, @Stance, @PersonId, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    -- Records already naming someone who is new to the directory are theirs now.
    IF @NewName IS NOT NULL
        EXEC internal.usp_Person_LinkNames @ActorUserId = @ActorUserId, @Name = @NewName;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.Stakeholder', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(CONCAT(ISNULL(@FirstName, N''), N' ', ISNULL(@LastName, N'')))), 255), N''),
            (SELECT StakeholderId, [ProjectId], [FirstName], [LastName], [DepartmentOrganization], [ProjectRole], [RoleDescription], [PhoneNumber], [PhoneExt], [Mobile], [EmailAddress], [PhysicalLocation], [OrgTitle], [CommunicationPreference], [EngagementLevel], [CommunicationPurpose], [KeyMessageStrategy], [CommunicationFrequency], [AdditionalNotes], [Power], [Interest], [Stance], PersonId
             FROM app.Stakeholder WHERE StakeholderId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT StakeholderId,
           [ProjectId],
           [FirstName],
           [LastName],
           [DepartmentOrganization],
           [ProjectRole],
           [RoleDescription],
           [PhoneNumber],
           [PhoneExt],
           [Mobile],
           [EmailAddress],
           [PhysicalLocation],
           [OrgTitle],
           [CommunicationPreference],
           [EngagementLevel],
           [CommunicationPurpose],
           [KeyMessageStrategy],
           [CommunicationFrequency],
           [AdditionalNotes],
           [Power],
           [Interest],
           [Stance],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer,
           PersonId
    FROM app.Stakeholder
    WHERE StakeholderId = @Id;
END;
GO
