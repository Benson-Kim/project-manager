-- usp_GovernanceReport_SetApprovals — replace a report's approvals table and return the new rows.
-- @ApprovalsJson is an array of { approverUserId, name, title, signatureText, approvalStatus,
--   dateOfIssue, versionLabel }, in the order they are to appear. The whole table is replaced, so
--   a row the author removed in the editor is removed here.
-- Every approverUserId is checked under the project lock: it must be an active account that can
--   reach this project, so a report cannot name an approver who could never have read it.
-- A Final report's approvals stay editable — a signature arrives after the document is issued,
--   which is the whole point of the table — but its content does not.
-- Project ownership check: @ActorUserId must reach the report's project at Manager
--   (FORBIDDEN_ROW 50003).
-- Entity app.GovernanceReportApproval (migration 121). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_SetApprovals
    @ReportId      INT,
    @ApprovalsJson NVARCHAR(MAX),
    @ActorUserId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ProjectId INT, @ReportScope VARCHAR(10);
    SELECT @ProjectId = ProjectId, @ReportScope = VisibilityScope FROM app.GovernanceReport
    WHERE ReportId = @ReportId AND IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    -- An Internal report does not exist for an external member of its project.
    DECLARE @ScopeRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ScopeRole OUTPUT;
    IF EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ScopeRole, @ActorUserId, @ProjectId, @ReportScope)
               WHERE CanSee = 0)
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    SET @ApprovalsJson = ISNULL(NULLIF(TRIM(@ApprovalsJson), N''), N'[]');
    IF ISJSON(@ApprovalsJson) <> 1 OR LEFT(LTRIM(@ApprovalsJson), 1) <> N'['
        THROW 50004, N'VALIDATION:The approvals could not be read', 1;

    IF EXISTS (SELECT 1 FROM OPENJSON(@ApprovalsJson) AS j WHERE j.[type] <> 5)
        THROW 50004, N'VALIDATION:The approvals could not be read', 1;

    DECLARE @Raw TABLE (
        SortOrder      INT IDENTITY(0,1),
        ApproverUserId NVARCHAR(100),
        [Name]         NVARCHAR(255),
        Title          NVARCHAR(255),
        SignatureText  NVARCHAR(255),
        ApprovalStatus NVARCHAR(20),
        DateOfIssue    NVARCHAR(100),
        VersionLabel   NVARCHAR(20),
        PersonId       NVARCHAR(100)
    );

    INSERT INTO @Raw (ApproverUserId, [Name], Title, SignatureText, ApprovalStatus,
                      DateOfIssue, VersionLabel, PersonId)
    SELECT NULLIF(TRIM(j.ApproverUserId), N''),
           TRIM(j.[Name]),
           j.Title,
           j.SignatureText,
           ISNULL(NULLIF(TRIM(j.ApprovalStatus), N''), N'Pending'),
           NULLIF(TRIM(j.DateOfIssue), N''),
           j.VersionLabel,
           NULLIF(TRIM(j.PersonId), N'')
    FROM OPENJSON(@ApprovalsJson)
         WITH (ApproverUserId NVARCHAR(100) '$.approverUserId',
               [Name]         NVARCHAR(255) '$.name',
               Title          NVARCHAR(255) '$.title',
               SignatureText  NVARCHAR(255) '$.signatureText',
               ApprovalStatus NVARCHAR(20)  '$.approvalStatus',
               DateOfIssue    NVARCHAR(100) '$.dateOfIssue',
               VersionLabel   NVARCHAR(20)  '$.versionLabel',
               PersonId       NVARCHAR(100) '$.personId') AS j;

    IF EXISTS (SELECT 1 FROM @Raw
               WHERE (ApproverUserId IS NOT NULL
                      AND (TRY_CAST(ApproverUserId AS INT) IS NULL OR TRY_CAST(ApproverUserId AS INT) <= 0))
                  OR (PersonId IS NOT NULL AND ISNULL(TRY_CAST(PersonId AS INT), 0) <= 0)
                  OR (DateOfIssue IS NOT NULL AND TRY_CAST(DateOfIssue AS DATE) IS NULL))
        THROW 50004, N'VALIDATION:The approvals could not be read', 1;

    DECLARE @Rows TABLE (
        SortOrder      INT NOT NULL PRIMARY KEY,
        ApproverUserId INT,
        [Name]         NVARCHAR(255),
        Title          NVARCHAR(255),
        SignatureText  NVARCHAR(255),
        ApprovalStatus NVARCHAR(20),
        DateOfIssue    DATE,
        VersionLabel   NVARCHAR(20),
        PersonId       INT
    );

    INSERT INTO @Rows (SortOrder, ApproverUserId, [Name], Title, SignatureText, ApprovalStatus,
                       DateOfIssue, VersionLabel, PersonId)
    SELECT r.SortOrder,
           TRY_CAST(r.ApproverUserId AS INT),
           r.[Name],
           r.Title,
           r.SignatureText,
           r.ApprovalStatus,
           TRY_CAST(r.DateOfIssue AS DATE),
           r.VersionLabel,
           TRY_CAST(r.PersonId AS INT)
    FROM @Raw AS r;

    IF EXISTS (SELECT 1 FROM @Rows WHERE NULLIF(TRIM([Name]), N'') IS NULL)
        THROW 50004, N'VALIDATION:Every approver needs a name', 1;

    IF EXISTS (SELECT 1 FROM @Rows
               WHERE ApprovalStatus NOT IN (N'Pending', N'Approved', N'Rejected'))
        THROW 50004, N'VALIDATION:That is not an approval status', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF NOT EXISTS (SELECT 1 FROM app.GovernanceReport
                   WHERE ReportId = @ReportId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    IF EXISTS (
        SELECT 1 FROM @Rows x
        WHERE x.ApproverUserId IS NOT NULL
          AND NOT EXISTS (
              SELECT 1
              FROM auth.[User] u
              JOIN auth.Role ro ON ro.RoleId = u.RoleId
              CROSS APPLY dbo.ufn_AccessLevel_Resolve(ro.[Name], u.UserId, @ProjectId, 0) a
              WHERE u.UserId = x.ApproverUserId
                AND u.IsActive = 1
                AND u.IsDeleted = 0
                AND a.AccessLevel IS NOT NULL))
        THROW 50004, N'VALIDATION:That approver cannot reach this project', 1;

    DECLARE @Old TABLE (PersonId INT, [Name] NVARCHAR(255));
    INSERT INTO @Old (PersonId, [Name])
    SELECT PersonId, [Name] FROM app.GovernanceReportApproval WHERE ReportId = @ReportId;

    DECLARE @Sort INT, @RowName NVARCHAR(255), @Sent INT, @Person INT, @Own BIT;
    DECLARE listed CURSOR LOCAL STATIC FOR SELECT SortOrder, [Name], PersonId FROM @Rows ORDER BY SortOrder;
    OPEN listed;
    FETCH NEXT FROM listed INTO @Sort, @RowName, @Sent;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @Person = @Sent;
        IF @Person IS NULL
            SELECT @Person = p.PersonId
            FROM @Rows AS r
            JOIN app.Person AS p ON p.UserId = r.ApproverUserId AND p.IsDeleted = 0
            CROSS APPLY dbo.ufn_Person_NameKey(r.[Name]) AS k
            WHERE r.SortOrder = @Sort AND p.NameKey = k.NameKey;
        -- The approver's own person needs no pick, whoever can see them.
        SET @Own = CASE WHEN @Person IS NOT NULL AND @Sent IS NULL THEN 1 ELSE 0 END;

        DECLARE @StoredId INT, @StoredName NVARCHAR(255), @Held BIT;
        SELECT @StoredId = NULL, @StoredName = NULL,
               @Held = CASE WHEN EXISTS (SELECT 1 FROM @Old WHERE PersonId = @Sent) THEN 1 ELSE 0 END;
        SELECT TOP (1) @StoredId = o.PersonId, @StoredName = o.[Name]
        FROM @Old AS o
        CROSS APPLY dbo.ufn_Person_NameKey(o.[Name]) AS was
        CROSS APPLY dbo.ufn_Person_NameKey(@RowName) AS now
        WHERE was.NameKey = now.NameKey OR o.PersonId = @Sent
        ORDER BY CASE WHEN was.NameKey = now.NameKey THEN 0 ELSE 1 END,
                 CASE WHEN o.PersonId = @Sent THEN 0 ELSE 1 END;

        IF @Own = 0
            EXEC internal.usp_Person_ResolveListed @PersonId = @Person OUTPUT, @Name = @RowName,
                 @StoredPersonId = @StoredId, @StoredText = @StoredName, @IdHeld = @Held, @ActorUserId = @ActorUserId;

        UPDATE @Rows SET PersonId = @Person WHERE SortOrder = @Sort;
        FETCH NEXT FROM listed INTO @Sort, @RowName, @Sent;
    END;
    CLOSE listed;
    DEALLOCATE listed;

    -- An approver row is never linked to some other account's person.
    UPDATE r SET PersonId = NULL
    FROM @Rows AS r
    JOIN app.Person AS p ON p.PersonId = r.PersonId
    WHERE r.ApproverUserId IS NOT NULL AND p.UserId <> r.ApproverUserId;

    DELETE FROM app.GovernanceReportApproval WHERE ReportId = @ReportId;

    INSERT INTO app.GovernanceReportApproval
        (ReportId, ApproverUserId, [Name], Title, SignatureText, ApprovalStatus,
         DateOfIssue, VersionLabel, SortOrder, PersonId)
    SELECT @ReportId, ApproverUserId, [Name], Title, SignatureText, ApprovalStatus,
           DateOfIssue, VersionLabel, SortOrder, PersonId
    FROM @Rows
    ORDER BY SortOrder;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.GovernanceReportApproval',
            CAST(@ReportId AS NVARCHAR(64)),
            (SELECT ApprovalId, ApproverUserId, [Name], ApprovalStatus, VersionLabel
             FROM app.GovernanceReportApproval WHERE ReportId = @ReportId
             FOR JSON PATH));

    COMMIT;

    SELECT ApprovalId,
           ReportId,
           ApproverUserId,
           [Name],
           Title,
           SignatureText,
           ApprovalStatus,
           DateOfIssue,
           VersionLabel,
           SortOrder,
           PersonId
    FROM app.GovernanceReportApproval
    WHERE ReportId = @ReportId
    ORDER BY SortOrder ASC, ApprovalId ASC;
END;
GO
