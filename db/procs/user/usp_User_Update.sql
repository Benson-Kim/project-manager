-- usp_User_Update — profile/role/state update (NOT password — usp_User_SetPassword).
-- CONFLICT on @RowVer mismatch (ADR-0012); bumps SessionVersion when RoleId,
-- IsActive, or MustChangePassword changes so live JWT sessions are revoked.
-- Making an account inactive also turns its calendar links off and deletes its calendar
-- connections, as usp_User_Deactivate does.
-- Admin only, and never the actor's own role or active state, nor the last active Admin
-- (usp_User_AssertAdminChange, inside the transaction). Audits before/after in-transaction.
-- Module: auth-and-rbac (#4).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_User_Update
    @UserId             INT,
    @DisplayName        NVARCHAR(255),
    @Email              NVARCHAR(255) = NULL,
    @RoleId             INT,
    @IsActive           BIT,
    @MustChangePassword BIT,
    @RowVer             BIGINT,
    @ActorUserId        INT,
    @IpAddress          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @DisplayName = LTRIM(RTRIM(@DisplayName));
    SET @Email = NULLIF(LTRIM(RTRIM(@Email)), N'');
    IF @DisplayName IS NULL OR @DisplayName = N''
        THROW 50004, N'VALIDATION:DisplayName is required', 1;
    IF NOT EXISTS (SELECT 1 FROM auth.Role WHERE RoleId = @RoleId)
        THROW 50004, N'VALIDATION:Unknown role', 1;

    BEGIN TRAN;

    EXEC dbo.usp_User_AssertAdminChange
        @UserId = @UserId, @ActorUserId = @ActorUserId,
        @NewRoleId = @RoleId, @NewIsActive = @IsActive;

    DECLARE @Before NVARCHAR(MAX);
    SELECT @Before = (SELECT UserId, Username, DisplayName, Email, RoleId, IsActive, MustChangePassword, SessionVersion
                      FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM auth.[User] WITH (UPDLOCK, HOLDLOCK)
    WHERE UserId = @UserId AND IsDeleted = 0;

    IF @Before IS NULL
        THROW 50001, N'NOT_FOUND:User not found', 1;

    UPDATE auth.[User]
    SET DisplayName = @DisplayName,
        Email = @Email,
        RoleId = @RoleId,
        IsActive = @IsActive,
        MustChangePassword = @MustChangePassword,
        SessionVersion = SessionVersion
            + CASE WHEN RoleId <> @RoleId
                        OR IsActive <> @IsActive
                        OR MustChangePassword <> @MustChangePassword
                   THEN 1 ELSE 0 END,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE UserId = @UserId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:User was changed by someone else — reload and retry', 1;

    DECLARE @PersonId INT, @Renamed BIT, @Reactivated BIT, @Unverified BIT;
    SELECT @PersonId = PersonId, @Unverified = NameUnverified,
           @Renamed = CASE WHEN DisplayName = LEFT(@DisplayName, 200) COLLATE Latin1_General_100_BIN2 THEN 0 ELSE 1 END,
           @Reactivated = CASE WHEN IsActive = 0 AND @IsActive = 1 THEN 1 ELSE 0 END
    FROM app.Person WITH (UPDLOCK, HOLDLOCK)
    WHERE UserId = @UserId AND IsDeleted = 0;

    -- ADR-0089: the account's person follows the account.
    UPDATE app.Person
    SET NameUnverified = CASE WHEN @UserId <> @ActorUserId THEN 0 ELSE NameUnverified END,
        DisplayName = LEFT(@DisplayName, 200),
        Email = CASE WHEN @Email IS NOT NULL
                      AND EXISTS (SELECT 1 FROM app.Person o WITH (UPDLOCK, HOLDLOCK)
                                  WHERE o.Email = @Email AND o.IsDeleted = 0
                                    AND (o.UserId IS NULL OR o.UserId <> @UserId))
                     THEN NULL ELSE @Email END,
        IsActive = @IsActive,
        UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE UserId = @UserId AND IsDeleted = 0;

    IF @IsActive = 0
    BEGIN
        EXEC dbo.usp_CalendarFeed_RevokeAllForUser @UserId = @UserId, @ActorUserId = @ActorUserId;
        EXEC dbo.usp_CalendarConnection_RemoveAllForUser @UserId = @UserId, @ActorUserId = @ActorUserId;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'Update', N'auth.User', CAST(@UserId AS NVARCHAR(64)), @Before,
            (SELECT UserId, Username, DisplayName, Email, RoleId, IsActive, MustChangePassword, SessionVersion
             FROM auth.[User] WHERE UserId = @UserId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @IpAddress);

    COMMIT;

    -- After the commit, one statement at a time: a save holds its record while it reads the
    -- person, so writing records while the person is held would deadlock with it.
    EXEC internal.usp_Person_SyncNames @PersonId = @PersonId;

    BEGIN TRAN;
    IF @UserId <> @ActorUserId AND (@Renamed = 1 OR @Reactivated = 1 OR @Unverified = 1)
        EXEC internal.usp_Person_LinkNames @ActorUserId = @ActorUserId, @Name = @DisplayName;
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
