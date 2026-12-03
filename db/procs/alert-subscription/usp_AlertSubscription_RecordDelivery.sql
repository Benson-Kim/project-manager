-- usp_AlertSubscription_RecordDelivery — record one successful push of an alert to a
-- subscription for a local calendar day. The delivery list skips a recorded
-- (alert, subscription, day), so an alert is pushed once per subscription per day and an
-- alert due later the same day is still delivered. Recording the same delivery twice leaves
-- one row.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_AlertSubscription_RecordDelivery
    @AlertSubscriptionId INT,
    @TodoAlertId         INT,
    @AlertDate           DATE,
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @ActorUserId IS NULL OR @ActorUserId <= 0
        THROW 50003, N'FORBIDDEN_ROW:Active actor required', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @SubOwnerId INT;
    SELECT @SubOwnerId = UserId
    FROM app.AlertSubscription
    WHERE AlertSubscriptionId = @AlertSubscriptionId AND IsDeleted = 0;

    DECLARE @AlertRecipientId INT;
    SELECT @AlertRecipientId = COALESCE(a.RecipientUserId, t.CreatedBy)
    FROM app.TodoAlert AS a
    INNER JOIN app.TodoItem AS t ON t.TodoItemId = a.TodoItemId AND t.IsDeleted = 0
    WHERE a.TodoAlertId = @TodoAlertId AND a.IsDeleted = 0;

    IF @SubOwnerId IS NULL OR @AlertRecipientId IS NULL
        RETURN;

    IF (@ActorUserId <> @SubOwnerId OR @ActorUserId <> @AlertRecipientId) AND @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Not your alert subscription', 1;

    BEGIN TRAN;

    IF NOT EXISTS (
        SELECT 1 FROM app.TodoAlertDelivery WITH (UPDLOCK, HOLDLOCK)
        WHERE TodoAlertId = @TodoAlertId
          AND AlertSubscriptionId = @AlertSubscriptionId
          AND AlertDate = @AlertDate
    )
        INSERT INTO app.TodoAlertDelivery (TodoAlertId, AlertSubscriptionId, AlertDate)
        VALUES (@TodoAlertId, @AlertSubscriptionId, @AlertDate);

    UPDATE app.AlertSubscription
    SET LastPushSentAtUtc = SYSUTCDATETIME(),
        UpdatedAtUtc      = SYSUTCDATETIME(),
        UpdatedBy         = @ActorUserId
    WHERE AlertSubscriptionId = @AlertSubscriptionId
      AND IsDeleted = 0;

    COMMIT;
END;
GO
