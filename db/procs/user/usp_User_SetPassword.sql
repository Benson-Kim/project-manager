-- usp_User_SetPassword — replace the argon2id hash; clears MustChangePassword
-- (unless the actor is forcing a reset with @MustChangePassword = 1), resets
-- lockout counters and bumps SessionVersion so every other session is revoked.
-- The user's calendar links are turned off too: they open without a sign-in.
-- The audit row NEVER contains the hash. A user sets their own; only an Admin sets another's
-- (FORBIDDEN_ROW). Module: auth-and-rbac (#4).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_User_SetPassword
    @UserId             INT,
    @PasswordHash       NVARCHAR(255),
    @MustChangePassword BIT = 0,
    @ActorUserId        INT,
    @IpAddress          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @PasswordHash IS NULL OR LTRIM(RTRIM(@PasswordHash)) = N''
        THROW 50004, N'VALIDATION:PasswordHash is required', 1;
    IF @ActorUserId IS NULL OR @UserId <> @ActorUserId
    BEGIN
        DECLARE @ActorRole NVARCHAR(50);
        EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
        IF @ActorRole <> N'Admin'
            THROW 50003, N'FORBIDDEN_ROW:Only administrators can reset another user''s password', 1;
    END;
    ELSE IF NOT EXISTS (SELECT 1 FROM auth.[User] WHERE UserId = @UserId AND IsActive = 1 AND IsDeleted = 0)
        THROW 50003, N'FORBIDDEN_ROW:Unknown or inactive user', 1;

    IF NOT EXISTS (SELECT 1 FROM auth.[User] WHERE UserId = @UserId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:User not found', 1;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX);
    SELECT @Before = (SELECT UserId, MustChangePassword, SessionVersion, FailedLoginCount, LockedUntilUtc
                      FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM auth.[User] WITH (UPDLOCK, HOLDLOCK)
    WHERE UserId = @UserId AND IsDeleted = 0 AND (@UserId <> @ActorUserId OR IsActive = 1);

    IF @Before IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:User not found', 1;
    END;

    UPDATE auth.[User]
    SET PasswordHash = @PasswordHash,
        MustChangePassword = @MustChangePassword,
        FailedLoginCount = 0,
        LockedUntilUtc = NULL,
        LastFailedLoginUtc = NULL,
        SessionVersion = SessionVersion + 1,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE UserId = @UserId AND IsDeleted = 0 AND (@UserId <> @ActorUserId OR IsActive = 1);

    EXEC dbo.usp_CalendarFeed_RevokeAllForUser @UserId = @UserId, @ActorUserId = @ActorUserId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'SetPassword', N'auth.User', CAST(@UserId AS NVARCHAR(64)), @Before,
            (SELECT UserId, MustChangePassword, SessionVersion, FailedLoginCount, LockedUntilUtc
             FROM auth.[User] WHERE UserId = @UserId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @IpAddress);

    COMMIT;

    SELECT u.UserId, u.SessionVersion, CAST(u.RowVer AS BIGINT) AS RowVer
    FROM auth.[User] u
    WHERE u.UserId = @UserId;
END;
GO
