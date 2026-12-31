-- usp_User_Deactivate — set IsActive = 0 and bump SessionVersion (revokes live
-- JWT sessions immediately). Users are deactivated, not soft-deleted: their
-- identity must survive for audit attribution. CONFLICT on @RowVer mismatch. Admin only, never
-- the actor themselves nor the last active Admin (usp_User_AssertAdminChange). The linked person
-- (ADR-0083) becomes inactive as well; their work is left where it is. Their calendar links are
-- turned off and their calendar connections deleted, so reactivating the account brings neither back.
-- Module: auth-and-rbac (#4).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_User_Deactivate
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
        @UserId = @UserId, @ActorUserId = @ActorUserId, @NewIsActive = 0;

    DECLARE @Before NVARCHAR(MAX);
    SELECT @Before = (SELECT UserId, Username, IsActive, SessionVersion
                      FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM auth.[User]
    WHERE UserId = @UserId AND IsDeleted = 0;

    IF @Before IS NULL
        THROW 50001, N'NOT_FOUND:User not found', 1;

    UPDATE auth.[User]
    SET IsActive = 0,
        SessionVersion = SessionVersion + 1,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE UserId = @UserId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:User was changed by someone else — reload and retry', 1;

    -- The person behind the account is inactive too; the work they hold is handed on by
    -- usp_Person_Offboard, never here.
    UPDATE app.Person
    SET IsActive = 0, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE UserId = @UserId AND IsDeleted = 0 AND IsActive = 1;

    EXEC dbo.usp_CalendarFeed_RevokeAllForUser @UserId = @UserId, @ActorUserId = @ActorUserId;
    EXEC dbo.usp_CalendarConnection_RemoveAllForUser @UserId = @UserId, @ActorUserId = @ActorUserId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'Deactivate', N'auth.User', CAST(@UserId AS NVARCHAR(64)), @Before,
            (SELECT UserId, Username, IsActive, SessionVersion
             FROM auth.[User] WHERE UserId = @UserId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @IpAddress);

    COMMIT;
END;
GO
