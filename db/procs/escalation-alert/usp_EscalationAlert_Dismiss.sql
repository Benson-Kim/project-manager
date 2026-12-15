-- usp_EscalationAlert_Dismiss — the actor puts away one of their escalation alerts (ADR-0091).
-- Dismissing one already dismissed changes nothing. The alert stays, so the same overdue record
-- never raises it again for this recipient.
-- Access: own alerts only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW (someone else's alert).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_EscalationAlert_Dismiss
    @ActorUserId       INT,
    @EscalationAlertId BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @RecipientId INT, @ProjectId INT, @Title NVARCHAR(300), @DismissedAtUtc DATETIME2;
    SELECT @RecipientId = RecipientUserId, @ProjectId = ProjectId, @Title = Title, @DismissedAtUtc = DismissedAtUtc
    FROM app.EscalationAlert WITH (UPDLOCK, HOLDLOCK)
    WHERE EscalationAlertId = @EscalationAlertId;

    IF @RecipientId IS NULL
        THROW 50001, N'NOT_FOUND:Alert not found', 1;
    IF @RecipientId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only dismiss your own alerts', 1;

    IF @DismissedAtUtc IS NULL
    BEGIN
        UPDATE app.EscalationAlert
        SET DismissedAtUtc = SYSUTCDATETIME()
        WHERE EscalationAlertId = @EscalationAlertId;

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        VALUES (@ActorUserId, @ProjectId, N'Dismiss', N'app.EscalationAlert', CAST(@EscalationAlertId AS NVARCHAR(64)),
                LEFT(@Title, 255), N'{"Dismissed":false}', N'{"Dismissed":true}');
    END;

    COMMIT;
END;
GO
