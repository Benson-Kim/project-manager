-- usp_TodoAlert_CompletePushDispatch — release the Web Push dispatch lease and
-- advance the cross-worker paging cursor when this worker still owns the lease.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoAlert_CompletePushDispatch
    @HolderToken              UNIQUEIDENTIFIER,
    @UpdateCursor             BIT = 0,
    @AfterTodoAlertId         INT = NULL,
    @AfterAlertSubscriptionId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @HolderToken IS NULL
        RETURN;

    BEGIN TRAN;

    UPDATE app.PushDispatchLease WITH (UPDLOCK, HOLDLOCK)
    SET HolderToken = NULL,
        ExpiresAtUtc = NULL,
        AfterTodoAlertId = CASE WHEN @UpdateCursor = 1 THEN @AfterTodoAlertId ELSE AfterTodoAlertId END,
        AfterAlertSubscriptionId = CASE WHEN @UpdateCursor = 1 THEN @AfterAlertSubscriptionId ELSE AfterAlertSubscriptionId END,
        UpdatedAtUtc = SYSUTCDATETIME()
    WHERE LeaseName = N'todo-alerts'
      AND HolderToken = @HolderToken;

    COMMIT;
END;
GO
