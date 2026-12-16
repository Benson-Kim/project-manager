-- usp_ProjectCalendarFeed_Revoke — turn off one of the actor's calendar subscription links (ADR-0091).
-- The row stays, stamped RevokedAtUtc, and the link never resolves again. Revoking a link that is
-- already off changes nothing. Works even after the actor lost access to the project, so an old
-- link can always be turned off.
-- Access: own links only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW (someone else's link).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectCalendarFeed_Revoke
    @ActorUserId         INT,
    @CalendarFeedTokenId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @OwnerId INT, @ProjectId INT, @Label NVARCHAR(100), @RevokedAtUtc DATETIME2;
    SELECT @OwnerId = UserId, @ProjectId = ProjectId, @Label = Label, @RevokedAtUtc = RevokedAtUtc
    FROM app.ProjectCalendarFeedToken WITH (UPDLOCK, HOLDLOCK)
    WHERE CalendarFeedTokenId = @CalendarFeedTokenId;

    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar link not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only turn off your own calendar links', 1;

    IF @RevokedAtUtc IS NULL
    BEGIN
        UPDATE app.ProjectCalendarFeedToken
        SET RevokedAtUtc = SYSUTCDATETIME()
        WHERE CalendarFeedTokenId = @CalendarFeedTokenId;

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        VALUES (@ActorUserId, @ProjectId, N'Revoke', N'app.ProjectCalendarFeedToken', CAST(@CalendarFeedTokenId AS NVARCHAR(64)),
                COALESCE(@Label, (SELECT NULLIF(LEFT(LTRIM(RTRIM(ProjectName)), 255), N'') FROM app.Project WHERE ProjectId = @ProjectId)),
                N'{"Revoked":false}', N'{"Revoked":true}');
    END;

    COMMIT;
END;
GO
