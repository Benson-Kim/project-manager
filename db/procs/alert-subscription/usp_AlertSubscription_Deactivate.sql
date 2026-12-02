-- usp_AlertSubscription_Deactivate — retire an expired/invalid push endpoint.
-- Requires the subscription owner or an active Admin (@ActorUserId > 0).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_AlertSubscription_Deactivate
    @AlertSubscriptionId INT,
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @ActorUserId IS NULL OR @ActorUserId <= 0
        THROW 50003, N'FORBIDDEN_ROW:Active actor required', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @OwnerUserId INT;
    SELECT @OwnerUserId = UserId FROM app.AlertSubscription
    WHERE AlertSubscriptionId = @AlertSubscriptionId AND IsDeleted = 0;
    IF @OwnerUserId IS NULL RETURN;

    IF @ActorUserId <> @OwnerUserId AND @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Not your subscription', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT AlertSubscriptionId, UserId, EndpointHash, IsDeleted
         FROM app.AlertSubscription
         WHERE AlertSubscriptionId = @AlertSubscriptionId AND IsDeleted = 0
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    BEGIN TRAN;
    UPDATE app.AlertSubscription
    SET IsDeleted = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy = @ActorUserId,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE AlertSubscriptionId = @AlertSubscriptionId AND IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Deactivate', N'app.AlertSubscription',
            CAST(@AlertSubscriptionId AS NVARCHAR(64)), @Before);
    COMMIT;
END;
GO
