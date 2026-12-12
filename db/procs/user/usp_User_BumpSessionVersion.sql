-- usp_User_BumpSessionVersion — server-side JWT revocation : tokens
-- carry the SessionVersion they were minted with; bumping it invalidates every
-- outstanding session on the next request. Module: auth-and-rbac (#4).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_User_BumpSessionVersion
    @UserId      INT,
    @ActorUserId INT,
    @IpAddress   NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @ActorUserId IS NULL OR @ActorUserId <= 0
        THROW 50003, N'FORBIDDEN_ROW:Active actor required', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @UserId <> @ActorUserId AND @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only self or Admin may bump session version', 1;

    IF NOT EXISTS (SELECT 1 FROM auth.[User] WHERE UserId = @UserId AND IsActive = 1 AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:User not found', 1;

    BEGIN TRAN;

    UPDATE auth.[User]
    SET SessionVersion = SessionVersion + 1,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE UserId = @UserId AND IsActive = 1 AND IsDeleted = 0;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:User not found', 1;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'BumpSessionVersion', N'auth.User', CAST(@UserId AS NVARCHAR(64)),
            (SELECT UserId, SessionVersion FROM auth.[User] WHERE UserId = @UserId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @IpAddress);

    COMMIT;

    SELECT SessionVersion FROM auth.[User] WHERE UserId = @UserId;
END;
GO
