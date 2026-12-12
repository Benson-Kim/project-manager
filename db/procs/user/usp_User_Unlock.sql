-- usp_User_Unlock — clear per-user lockout counters without forcing a password
-- reset. Admin only (usp_User_AssertAdminChange inside the transaction, before
-- any lookup or update). CONFLICT on @RowVer mismatch (ADR-0012). Audits
-- before/after lockout state in-transaction. Schema dbo grants EXECUTE to
-- app_executor / pm_web via db/security/app-login.sql. Module: admin-users.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_User_Unlock
    @UserId      INT,
    @RowVer      BIGINT,
    @ActorUserId INT,
    @IpAddress   NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    EXEC dbo.usp_User_AssertAdminChange
        @UserId = @UserId, @ActorUserId = @ActorUserId, @NewIsActive = 1;

    DECLARE @Before NVARCHAR(MAX);
    SELECT @Before = (SELECT UserId, Username, FailedLoginCount, LockedUntilUtc
                      FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM auth.[User] WITH (UPDLOCK, HOLDLOCK)
    WHERE UserId = @UserId AND IsDeleted = 0;

    IF @Before IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:User not found', 1;
    END;

    UPDATE auth.[User]
    SET FailedLoginCount = 0,
        LockedUntilUtc = NULL,
        LastFailedLoginUtc = NULL,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE UserId = @UserId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONFLICT:User was changed by someone else — reload and retry', 1;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'Unlock', N'auth.User', CAST(@UserId AS NVARCHAR(64)), @Before,
            (SELECT UserId, Username, FailedLoginCount, LockedUntilUtc
             FROM auth.[User] WHERE UserId = @UserId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @IpAddress);

    COMMIT;

    SELECT u.UserId, u.Username, u.DisplayName, u.Email, u.RoleId, r.Name AS RoleName,
           u.IsActive, u.MustChangePassword, u.FailedLoginCount, u.LockedUntilUtc,
           u.SessionVersion, u.CreatedAtUtc, u.UpdatedAtUtc,
           CAST(u.RowVer AS BIGINT) AS RowVer
    FROM auth.[User] u
    JOIN auth.Role r ON r.RoleId = u.RoleId
    WHERE u.UserId = @UserId;
END;
GO
