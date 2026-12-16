-- usp_TodoAlert_ClaimPushDispatch — atomically claim the cross-worker Web Push
-- dispatch lease and read the saved paging cursor (AUD-REL-H3).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoAlert_ClaimPushDispatch
    @HolderToken  UNIQUEIDENTIFIER,
    @LeaseSeconds INT = 300
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @HolderToken IS NULL
        THROW 50004, N'VALIDATION:HolderToken is required', 1;

    DECLARE @Seconds INT = CASE
        WHEN @LeaseSeconds IS NULL OR @LeaseSeconds < 30 THEN 30
        WHEN @LeaseSeconds > 3600 THEN 3600
        ELSE @LeaseSeconds
    END;

    DECLARE @NowUtc DATETIME2 = SYSUTCDATETIME();
    DECLARE @ExpiresAtUtc DATETIME2 = DATEADD(SECOND, @Seconds, @NowUtc);
    DECLARE @Acquired BIT = 0;
    DECLARE @AfterTodoAlertId INT = NULL;
    DECLARE @AfterAlertSubscriptionId INT = NULL;

    BEGIN TRAN;

    DECLARE @LockRes INT;
    EXEC @LockRes = sp_getapplock
         @Resource = N'todo-alerts:push-dispatch-claim',
         @LockMode = 'Exclusive',
         @LockOwner = 'Transaction',
         @LockTimeout = 5000;
    IF @LockRes < 0
    BEGIN
        IF XACT_STATE() = 1
            COMMIT;
        ELSE
            THROW 50004, N'TRANSIENT:Could not acquire push dispatch lock', 1;

        SELECT CAST(0 AS BIT) AS Acquired,
               CAST(NULL AS INT) AS AfterTodoAlertId,
               CAST(NULL AS INT) AS AfterAlertSubscriptionId;
        RETURN;
    END;

    DECLARE @CurrentHolder UNIQUEIDENTIFIER, @CurrentExpires DATETIME2;
    SELECT @CurrentHolder = HolderToken,
           @CurrentExpires = ExpiresAtUtc,
           @AfterTodoAlertId = AfterTodoAlertId,
           @AfterAlertSubscriptionId = AfterAlertSubscriptionId
    FROM app.PushDispatchLease WITH (UPDLOCK, HOLDLOCK)
    WHERE LeaseName = N'todo-alerts';

    IF @@ROWCOUNT = 0
    BEGIN
        INSERT INTO app.PushDispatchLease (LeaseName, HolderToken, ExpiresAtUtc, UpdatedAtUtc)
        VALUES (N'todo-alerts', @HolderToken, @ExpiresAtUtc, @NowUtc);
        SET @Acquired = 1;
    END
    ELSE IF @CurrentHolder IS NULL OR @CurrentExpires IS NULL OR @CurrentExpires <= @NowUtc
    BEGIN
        UPDATE app.PushDispatchLease
        SET HolderToken = @HolderToken,
            ExpiresAtUtc = @ExpiresAtUtc,
            UpdatedAtUtc = @NowUtc
        WHERE LeaseName = N'todo-alerts';
        SET @Acquired = 1;
    END
    ELSE
    BEGIN
        SET @AfterTodoAlertId = NULL;
        SET @AfterAlertSubscriptionId = NULL;
    END;

    COMMIT;

    SELECT @Acquired AS Acquired,
           @AfterTodoAlertId AS AfterTodoAlertId,
           @AfterAlertSubscriptionId AS AfterAlertSubscriptionId;
END;
GO
