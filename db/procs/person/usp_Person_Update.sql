-- usp_Person_Update — change a person's details (ADR-0083).
-- Access: an Admin changes everything; the person themself (the account linked to the row)
--   changes their name only; whoever added a person without an account (ADR-0089) changes their
--   name and email. Every other value they send is ignored. Anyone else: 50003.
-- Their to-dos take the new name.
-- THROW 50001 NOT_FOUND, 50002 CONFLICT (stale RowVer), 50003 FORBIDDEN_ROW, 50004 VALIDATION,
-- 50005 DUPLICATE (another live person holds the email). One audit row. Returns PersonId, RowVer.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_Update
    @ActorUserId        INT,
    @DisplayName        NVARCHAR(200),
    @Email              NVARCHAR(320) = NULL,
    @IsExternal         BIT = 0,
    @RoleTitle          NVARCHAR(100) = NULL,
    @Department         NVARCHAR(100) = NULL,
    @DefaultWeeklyHours DECIMAL(5, 2) = NULL,
    @DefaultHourlyRate  DECIMAL(12, 2) = NULL,
    @PersonId           INT,
    @RowVer             BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @LinkedUserId INT, @CreatedBy INT, @Found BIT = 0;
    SELECT @LinkedUserId = UserId, @CreatedBy = CreatedBy, @Found = 1
    FROM app.Person WHERE PersonId = @PersonId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Person not found', 1;

    DECLARE @Self BIT = CASE WHEN @LinkedUserId = @ActorUserId THEN 1 ELSE 0 END;
    DECLARE @AddedByActor BIT =
        CASE WHEN @LinkedUserId IS NULL AND @CreatedBy = @ActorUserId THEN 1 ELSE 0 END;
    IF @ActorRole <> N'Admin' AND @Self = 0 AND @AddedByActor = 0
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can change someone else''s details', 1;

    BEGIN TRAN;

    IF @ActorRole <> N'Admin'
        SELECT @Email = CASE WHEN @AddedByActor = 1 THEN @Email ELSE Email END,
               @IsExternal = IsExternal, @RoleTitle = RoleTitle, @Department = Department,
               @DefaultWeeklyHours = DefaultWeeklyHours, @DefaultHourlyRate = DefaultHourlyRate
        FROM app.Person WITH (UPDLOCK, HOLDLOCK) WHERE PersonId = @PersonId;

    EXEC internal.usp_Person_AssertDetails
         @PersonId = @PersonId, @DisplayName = @DisplayName OUTPUT, @Email = @Email OUTPUT,
         @RoleTitle = @RoleTitle OUTPUT, @Department = @Department OUTPUT,
         @DefaultWeeklyHours = @DefaultWeeklyHours OUTPUT, @DefaultHourlyRate = @DefaultHourlyRate;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT PersonId, DisplayName, Email, IsExternal, RoleTitle, Department, DefaultWeeklyHours,
                DefaultHourlyRate
         FROM app.Person WHERE PersonId = @PersonId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    UPDATE app.Person
    SET DisplayName = @DisplayName,
        Email = @Email,
        IsExternal = ISNULL(@IsExternal, 0),
        RoleTitle = @RoleTitle,
        Department = @Department,
        DefaultWeeklyHours = @DefaultWeeklyHours,
        DefaultHourlyRate = @DefaultHourlyRate,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE PersonId = @PersonId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This person was changed by someone else. Open them again', 1;

    -- Their to-dos show the new name.
    UPDATE app.TodoItem SET Assignee = @DisplayName
    WHERE AssigneePersonId = @PersonId AND IsDeleted = 0 AND ISNULL(Assignee, N'') <> @DisplayName;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.Person', CAST(@PersonId AS NVARCHAR(64)), @DisplayName, @Before,
            (SELECT PersonId, DisplayName, Email, IsExternal, RoleTitle, Department, DefaultWeeklyHours,
                    DefaultHourlyRate
             FROM app.Person WHERE PersonId = @PersonId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    SELECT PersonId, CAST(RowVer AS BIGINT) AS RowVer FROM app.Person WHERE PersonId = @PersonId;
END;
GO
