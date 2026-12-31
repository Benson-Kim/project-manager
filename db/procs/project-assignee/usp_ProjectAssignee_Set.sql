-- usp_ProjectAssignee_Set — replace the FULL team of a project in one transaction (req 0.3,
-- ADR-0021), audited in-transaction. The only write path for assignments, so it owns their rules.
-- @AssigneesJson: JSON array
--   [{"role":"Project manager","personName":"…","userId":12,"accessLevel":"Manager","isExternal":false}, …]
--   * role: the title shown in the team, a live option of the managed list 'project-assignee.title'
--   * isExternal: defaults to 0. When 1, the member is an external client/vendor and cannot read
--     VisibilityScope = 'Internal' records. If one user holds multiple titles in the same project,
--     all rows for that UserId must agree on IsExternal.
--   * personId (optional): the directory person this member is (ADR-0083). A member with an
--     account is always that account's person; personId names the person for one without.
--     It records who the member is and grants nothing.
--   * A person who leaves the team (no incoming row with their userId) loses their permission
--     overrides in this project (app.ProjectPermissionOverride, ADR-0024).
-- Row-level access: the actor needs Manager on the project (dbo.usp_Project_AssertAccess).
-- A non-Admin actor cannot remove their own Manager access (THROW 50004), or mark themselves external.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectAssignee_Set
    @ProjectId     INT,
    @AssigneesJson NVARCHAR(MAX),
    @ActorUserId   INT,
    @IpAddress     NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @AssigneesJson IS NULL OR ISJSON(@AssigneesJson) <> 1 OR LEFT(LTRIM(@AssigneesJson), 1) <> N'['
        THROW 50004, N'VALIDATION:AssigneesJson must be a JSON array', 1;

    DECLARE @Raw TABLE (
        [Role]          NVARCHAR(50)  NULL,
        [PersonName]    NVARCHAR(255) NULL,
        [UserIdRaw]     NVARCHAR(100) NULL,
        [AccessLevel]   NVARCHAR(20)  NULL,
        [IsExternalRaw] NVARCHAR(50)  NULL,
        [PersonIdRaw]   NVARCHAR(100) NULL
    );
    INSERT INTO @Raw ([Role], [PersonName], [UserIdRaw], [AccessLevel], [IsExternalRaw], [PersonIdRaw])
    SELECT j.[Role],
           j.[PersonName],
           j.[UserIdRaw],
           j.[AccessLevel],
           j.[IsExternalRaw],
           j.[PersonIdRaw]
    FROM OPENJSON(@AssigneesJson)
         WITH ([Role]          NVARCHAR(50)  '$.role',
               [PersonName]    NVARCHAR(255) '$.personName',
               [UserIdRaw]     NVARCHAR(100) '$.userId',
               [AccessLevel]   NVARCHAR(20)  '$.accessLevel',
               [IsExternalRaw] NVARCHAR(50)  '$.isExternal',
               [PersonIdRaw]   NVARCHAR(100) '$.personId') AS j;

    IF EXISTS (SELECT 1 FROM @Raw
               WHERE ([UserIdRaw] IS NOT NULL AND TRY_CAST([UserIdRaw] AS INT) IS NULL)
                  OR ([PersonIdRaw] IS NOT NULL AND TRY_CAST([PersonIdRaw] AS INT) IS NULL)
                  OR ([IsExternalRaw] IS NOT NULL
                      AND LOWER(LTRIM(RTRIM([IsExternalRaw]))) NOT IN (N'true', N'false', N'1', N'0')))
        THROW 50004, N'VALIDATION:Invalid team member id or external flag', 1;

    DECLARE @Incoming TABLE (
        [Role]        NVARCHAR(50)  NULL,
        [PersonName]  NVARCHAR(255) NULL,
        [UserId]      INT           NULL,
        [AccessLevel] NVARCHAR(20)  NULL,
        [IsExternal]  BIT           NOT NULL,
        [PersonId]    INT           NULL
    );
    INSERT INTO @Incoming ([Role], [PersonName], [UserId], [AccessLevel], [IsExternal], [PersonId])
    SELECT r.[Role],
           COALESCE(u.DisplayName, LTRIM(RTRIM(r.[PersonName]))),
           TRY_CAST(r.[UserIdRaw] AS INT),
           CASE WHEN TRY_CAST(r.[UserIdRaw] AS INT) IS NULL THEN N'Viewer' ELSE r.[AccessLevel] END,
           CASE WHEN LOWER(LTRIM(RTRIM(ISNULL(r.[IsExternalRaw], N'')))) IN (N'true', N'1')
                THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END,
           TRY_CAST(r.[PersonIdRaw] AS INT)
    FROM @Raw r
    LEFT JOIN auth.[User] u ON u.UserId = TRY_CAST(r.[UserIdRaw] AS INT) AND u.IsActive = 1 AND u.IsDeleted = 0;

    IF EXISTS (SELECT 1 FROM @Incoming
               WHERE [Role] IS NULL OR [PersonName] IS NULL OR [PersonName] = N'')
        THROW 50004, N'VALIDATION:Each team member needs a valid role and a name', 1;

    IF EXISTS (SELECT 1 FROM @Incoming i
               WHERE i.[UserId] IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM auth.[User] u
                                 WHERE u.UserId = i.[UserId] AND u.IsActive = 1 AND u.IsDeleted = 0))
        THROW 50004, N'VALIDATION:Each linked account must be an active user', 1;

    IF EXISTS (SELECT 1 FROM @Incoming i
               WHERE i.[PersonId] IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM app.Person p
                                 WHERE p.PersonId = i.[PersonId] AND p.IsDeleted = 0
                                   AND (i.[UserId] IS NULL OR p.UserId = i.[UserId])))
        THROW 50004, N'VALIDATION:Each person must be someone in the directory', 1;

    IF EXISTS (SELECT 1 FROM @Incoming i
               WHERE NOT EXISTS (SELECT 1 FROM auth.AccessLevel al WHERE al.Name = i.[AccessLevel]))
        THROW 50004, N'VALIDATION:Each team member needs a valid access level', 1;

    IF EXISTS (SELECT 1 FROM @Incoming GROUP BY [Role], [PersonName] HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:Each person can hold a role only once', 1;

    IF EXISTS (SELECT 1 FROM @Incoming WHERE [UserId] IS NOT NULL GROUP BY [UserId] HAVING COUNT(DISTINCT [IsExternal]) > 1)
        THROW 50004, N'VALIDATION:A user cannot be both internal and external on the same project', 1;

    BEGIN TRAN;

    DECLARE @ProjectName NVARCHAR(255);
    SELECT @ProjectName = ProjectName
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @ProjectName IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    -- Titles come from the managed list; a title a member already holds may be a retired one.
    DECLARE @Title NVARCHAR(255), @HeldTitle NVARCHAR(255), @Canonical NVARCHAR(255);
    DECLARE titles CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT [Role] FROM @Incoming;
    OPEN titles;
    FETCH NEXT FROM titles INTO @Title;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @HeldTitle = (SELECT TOP (1) pa.[Role] FROM app.ProjectAssignee pa
                          WHERE pa.ProjectId = @ProjectId AND pa.IsDeleted = 0 AND pa.[Role] = @Title);
        SET @Canonical = @Title;
        EXEC dbo.usp_LookupList_AssertLabel
             @ListKey = N'project-assignee.title', @Label = @Canonical OUTPUT,
             @CurrentLabel = @HeldTitle;
        UPDATE @Incoming SET [Role] = @Canonical WHERE [Role] = @Title;
        FETCH NEXT FROM titles INTO @Title;
    END;
    CLOSE titles;
    DEALLOCATE titles;

    IF EXISTS (SELECT 1 FROM @Incoming GROUP BY [Role], [PersonName] HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:Each person can hold a role only once', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole <> N'Admin'
       AND NOT EXISTS (
           SELECT 1 FROM @Incoming
           WHERE [UserId] = @ActorUserId AND [AccessLevel] = N'Manager' AND [IsExternal] = 0
       )
        THROW 50004, N'VALIDATION:You cannot remove your own internal manager access', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ProjectAssigneeId, [Role], [PersonName], [UserId], [AccessLevel], [IsExternal]
         FROM app.ProjectAssignee WHERE ProjectId = @ProjectId AND IsDeleted = 0
         FOR JSON PATH);

    -- Soft-delete assignees not in the incoming set.
    UPDATE pa SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
    FROM app.ProjectAssignee pa
    WHERE pa.ProjectId = @ProjectId AND pa.IsDeleted = 0
      AND NOT EXISTS (SELECT 1 FROM @Incoming i
                      WHERE i.[Role] = pa.[Role] AND i.[PersonName] = pa.[PersonName]);

    -- People no longer on the team lose their permission overrides here (ADR-0024).
    DELETE o
    FROM app.ProjectPermissionOverride o
    WHERE o.ProjectId = @ProjectId
      AND NOT EXISTS (SELECT 1 FROM @Incoming i WHERE i.[UserId] = o.UserId);

    -- Update live matches whose account link, access level, or external status changed.
    UPDATE pa SET [UserId] = i.[UserId], [AccessLevel] = i.[AccessLevel], [IsExternal] = i.[IsExternal],
                  UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM app.ProjectAssignee pa
    JOIN @Incoming i ON i.[Role] = pa.[Role] AND i.[PersonName] = pa.[PersonName]
    WHERE pa.ProjectId = @ProjectId AND pa.IsDeleted = 0
      AND (ISNULL(pa.[UserId], 0) <> ISNULL(i.[UserId], 0)
           OR pa.[AccessLevel] <> i.[AccessLevel]
           OR pa.[IsExternal] <> i.[IsExternal]);

    -- Revive the latest soft-deleted match when no live row exists.
    UPDATE pa SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                  [UserId] = i.[UserId], [AccessLevel] = i.[AccessLevel], [IsExternal] = i.[IsExternal],
                  UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM app.ProjectAssignee pa
    JOIN @Incoming i ON i.[Role] = pa.[Role] AND i.[PersonName] = pa.[PersonName]
    WHERE pa.ProjectId = @ProjectId AND pa.IsDeleted = 1
      AND pa.ProjectAssigneeId = (SELECT MAX(d.ProjectAssigneeId) FROM app.ProjectAssignee d
                                  WHERE d.ProjectId = @ProjectId AND d.IsDeleted = 1
                                    AND d.[Role] = i.[Role] AND d.[PersonName] = i.[PersonName])
      AND NOT EXISTS (SELECT 1 FROM app.ProjectAssignee live
                      WHERE live.ProjectId = @ProjectId AND live.IsDeleted = 0
                        AND live.[Role] = i.[Role] AND live.[PersonName] = i.[PersonName]);

    -- Insert genuinely new assignees.
    DECLARE @Added TABLE (ProjectAssigneeId INT NOT NULL);
    INSERT INTO app.ProjectAssignee ([ProjectId], [Role], [PersonName], [UserId], [AccessLevel], [IsExternal], CreatedBy)
    OUTPUT inserted.ProjectAssigneeId INTO @Added
    SELECT @ProjectId, i.[Role], i.[PersonName], i.[UserId], i.[AccessLevel], i.[IsExternal], @ActorUserId
    FROM @Incoming i
    WHERE NOT EXISTS (SELECT 1 FROM app.ProjectAssignee pa
                      WHERE pa.ProjectId = @ProjectId AND pa.IsDeleted = 0
                        AND pa.[Role] = i.[Role] AND pa.[PersonName] = i.[PersonName]);

    -- Each member is someone in the directory (ADR-0083): an account's own person, or the person
    -- the caller named. Access still comes from UserId and AccessLevel alone.
    DECLARE @NeedsPerson INT;
    DECLARE needs CURSOR LOCAL FAST_FORWARD FOR
        SELECT DISTINCT i.[UserId] FROM @Incoming i
        WHERE i.[UserId] IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM app.Person p WHERE p.UserId = i.[UserId] AND p.IsDeleted = 0);
    OPEN needs;
    FETCH NEXT FROM needs INTO @NeedsPerson;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        DECLARE @MadePerson INT;
        EXEC internal.usp_Person_EnsureForUser
             @UserId = @NeedsPerson, @ActorUserId = @ActorUserId, @PersonId = @MadePerson OUTPUT;
        FETCH NEXT FROM needs INTO @NeedsPerson;
    END;
    CLOSE needs;
    DEALLOCATE needs;

    UPDATE pa SET PersonId = COALESCE(p.PersonId, i.[PersonId])
    FROM app.ProjectAssignee pa
    JOIN @Incoming i ON i.[Role] = pa.[Role] AND i.[PersonName] = pa.[PersonName]
    LEFT JOIN app.Person p ON p.UserId = pa.[UserId] AND pa.[UserId] IS NOT NULL AND p.IsDeleted = 0
    WHERE pa.ProjectId = @ProjectId AND pa.IsDeleted = 0
      AND COALESCE(p.PersonId, i.[PersonId]) IS NOT NULL
      AND ISNULL(pa.PersonId, 0) <> COALESCE(p.PersonId, i.[PersonId]);

    -- A member added by a typed name that is one person's is that person.
    DECLARE @MemberId INT, @MemberName NVARCHAR(MAX), @MemberPerson INT;
    DECLARE typed CURSOR LOCAL FAST_FORWARD FOR
        SELECT pa.ProjectAssigneeId, pa.PersonName
        FROM app.ProjectAssignee AS pa
        JOIN @Added AS a ON a.ProjectAssigneeId = pa.ProjectAssigneeId
        WHERE pa.PersonId IS NULL AND pa.UserId IS NULL;
    OPEN typed;
    FETCH NEXT FROM typed INTO @MemberId, @MemberName;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @MemberPerson = NULL;
        EXEC internal.usp_Person_AssertPick @PersonId = @MemberPerson OUTPUT, @Text = @MemberName OUTPUT,
             @ActorUserId = @ActorUserId, @KeepAmbiguous = 1, @KeepText = 1;
        UPDATE app.ProjectAssignee SET PersonId = @MemberPerson WHERE ProjectAssigneeId = @MemberId;
        FETCH NEXT FROM typed INTO @MemberId, @MemberName;
    END;
    CLOSE typed;
    DEALLOCATE typed;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'Set', N'app.ProjectAssignee', CAST(@ProjectId AS NVARCHAR(64)),
            @ProjectId, LEFT(@ProjectName, 255), @Before,
            (SELECT ProjectAssigneeId, [Role], [PersonName], [UserId], [AccessLevel], [IsExternal], PersonId
             FROM app.ProjectAssignee WHERE ProjectId = @ProjectId AND IsDeleted = 0
             FOR JSON PATH),
            @IpAddress);

    COMMIT;

    SELECT ProjectAssigneeId,
           [ProjectId],
           [Role],
           [PersonName],
           [UserId],
           [AccessLevel],
           [IsExternal],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer,
           PersonId
    FROM app.ProjectAssignee
    WHERE ProjectId = @ProjectId AND IsDeleted = 0
    ORDER BY [Role] ASC, [PersonName] ASC;
END;
GO
