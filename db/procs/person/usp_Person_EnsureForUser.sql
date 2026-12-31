-- usp_Person_EnsureForUser — the person an account belongs to, made from the account when it has
-- none yet (ADR-0083: one person per account). Called inside the caller's transaction by the
-- procs that act for "me" (usp_User_Create, usp_NonWorkingDay_Create); the account's own email
-- goes on the person only when no other live person holds it.
-- Internal: never granted to the application; it refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_EnsureForUser
    @UserId      INT,
    @ActorUserId INT,
    @PersonId    INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:A person is made inside the save that needs it', 1;

    DECLARE @LockRes INT;
    EXEC @LockRes = sp_getapplock
         @Resource = N'app.Person.EnsureForUser',
         @LockMode = 'Exclusive',
         @LockOwner = 'Transaction',
         @LockTimeout = 10000;
    IF @LockRes < 0
        THROW 50002, N'CONFLICT:Another account update is in progress — retry', 1;

    SET @PersonId = (SELECT PersonId FROM app.Person WITH (UPDLOCK, HOLDLOCK)
                     WHERE UserId = @UserId AND IsDeleted = 0);
    IF @PersonId IS NOT NULL
        RETURN;

    DECLARE @DisplayName NVARCHAR(200), @Email NVARCHAR(320), @IsActive BIT;
    SELECT @DisplayName = LEFT(COALESCE(NULLIF(LTRIM(RTRIM(u.DisplayName)), N''), u.Username), 200),
           @Email = NULLIF(LTRIM(RTRIM(u.Email)), N''),
           @IsActive = u.IsActive
    FROM auth.[User] AS u
    WHERE u.UserId = @UserId AND u.IsDeleted = 0;
    IF @DisplayName IS NULL
        THROW 50001, N'NOT_FOUND:User not found', 1;

    IF @Email IS NOT NULL
       AND EXISTS (SELECT 1 FROM app.Person WITH (UPDLOCK, HOLDLOCK) WHERE Email = @Email AND IsDeleted = 0)
        SET @Email = NULL;

    -- The name is the account's; only an administrator adding it vouches for stored records.
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    DECLARE @Vouched BIT = CASE WHEN @ActorRole = N'Admin' THEN 1 ELSE 0 END;

    INSERT INTO app.Person (DisplayName, Email, UserId, IsActive, CreatedBy, NameUnverified)
    VALUES (@DisplayName, @Email, @UserId, @IsActive, @ActorUserId, 1 - @Vouched);
    SET @PersonId = SCOPE_IDENTITY();
    IF @Vouched = 1
        EXEC internal.usp_Person_LinkNames @ActorUserId = @ActorUserId, @Name = @DisplayName;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.Person', CAST(@PersonId AS NVARCHAR(64)), @DisplayName,
            (SELECT PersonId, DisplayName, UserId, IsActive FROM app.Person WHERE PersonId = @PersonId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
END;
GO
