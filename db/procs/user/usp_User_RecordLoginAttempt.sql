-- usp_User_RecordLoginAttempt — per-user lockout state machine + in-proc audit
-- (STANDARDS §4: username lockout with backoff). Uses UPDLOCK, HOLDLOCK inside
-- a transaction to eliminate login/lockout TOCTOU races:
--   - On @Success = 1: requires IsDeleted = 0, IsActive = 1, and not currently
--     locked (refuses with 50004 if locked/deactivated mid-verification).
--   - On @Success = 0: decays FailedLoginCount back to 1 when LastFailedLoginUtc
--     is older than 30 minutes, applies exponential backoff (30 s · 2^(n-5),
--     capped at 30 min) from the 5th failure, updates LastFailedLoginUtc, and
--     records lockout transitions in AfterJson.
-- Returns the post-update lockout state. Module: auth-and-rbac (#4).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_User_RecordLoginAttempt
    @UserId    INT,
    @Success   BIT,
    @IpAddress NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @IsActive           BIT,
            @IsDeleted          BIT,
            @FailedLoginCount   INT,
            @LockedUntilUtc     DATETIME2,
            @LastFailedLoginUtc DATETIME2,
            @Now                DATETIME2 = SYSUTCDATETIME();

    SELECT @IsActive = IsActive,
           @IsDeleted = IsDeleted,
           @FailedLoginCount = FailedLoginCount,
           @LockedUntilUtc = LockedUntilUtc,
           @LastFailedLoginUtc = LastFailedLoginUtc
    FROM auth.[User] WITH (UPDLOCK, HOLDLOCK)
    WHERE UserId = @UserId;

    IF @IsDeleted IS NULL OR @IsDeleted = 1
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:User not found', 1;
    END;

    IF @Success = 1
    BEGIN
        IF @IsActive = 0 OR (@LockedUntilUtc IS NOT NULL AND @LockedUntilUtc > @Now)
        BEGIN
            INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson, IpAddress)
            VALUES (@UserId, N'LoginFailed', N'auth.User', CAST(@UserId AS NVARCHAR(64)),
                    N'{"reason":"locked_or_inactive"}', @IpAddress);
            COMMIT;
            THROW 50004, N'VALIDATION:Account is locked or inactive', 1;
        END;

        UPDATE auth.[User]
        SET FailedLoginCount = 0,
            LockedUntilUtc = NULL,
            LastFailedLoginUtc = NULL
        WHERE UserId = @UserId AND IsDeleted = 0 AND IsActive = 1;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, IpAddress)
        VALUES (@UserId, N'Login', N'auth.User', CAST(@UserId AS NVARCHAR(64)), @IpAddress);
    END
    ELSE
    BEGIN
        DECLARE @NextCount INT = CASE
            WHEN @LastFailedLoginUtc IS NULL OR @LastFailedLoginUtc < DATEADD(MINUTE, -30, @Now) THEN 1
            ELSE @FailedLoginCount + 1
        END;

        DECLARE @LockSeconds INT = CASE
            WHEN @NextCount >= 5 THEN
                CASE WHEN 30 * POWER(2, CASE WHEN @NextCount - 5 > 6 THEN 6 ELSE @NextCount - 5 END) > 1800
                     THEN 1800
                     ELSE 30 * POWER(2, CASE WHEN @NextCount - 5 > 6 THEN 6 ELSE @NextCount - 5 END)
                END
            ELSE 0
        END;

        DECLARE @NextLockedUntil DATETIME2 = CASE
            WHEN @NextCount >= 5 THEN DATEADD(SECOND, @LockSeconds, @Now)
            WHEN @LockedUntilUtc IS NOT NULL AND @LockedUntilUtc > @Now THEN @LockedUntilUtc
            ELSE NULL
        END;

        DECLARE @AfterJson NVARCHAR(MAX) = (
            SELECT @NextCount AS FailedLoginCount,
                   @NextLockedUntil AS LockedUntilUtc,
                   CAST(CASE WHEN @NextCount >= 5 AND (@LockedUntilUtc IS NULL OR @LockedUntilUtc <= @Now) THEN 1 ELSE 0 END AS BIT) AS LockedOut
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER
        );

        UPDATE auth.[User]
        SET FailedLoginCount = @NextCount,
            LockedUntilUtc = @NextLockedUntil,
            LastFailedLoginUtc = @Now
        WHERE UserId = @UserId AND IsDeleted = 0;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson, IpAddress)
        VALUES (@UserId, N'LoginFailed', N'auth.User', CAST(@UserId AS NVARCHAR(64)), @AfterJson, @IpAddress);
    END;

    COMMIT;

    SELECT FailedLoginCount, LockedUntilUtc
    FROM auth.[User]
    WHERE UserId = @UserId;
END;
GO
