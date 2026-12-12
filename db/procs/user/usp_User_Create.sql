-- usp_User_Create — insert one auth.User row; audits in-transaction; returns the
-- new row WITHOUT PasswordHash (only usp_User_GetByUsername exposes the hash,
-- and only to the credentials authorize() path). Admin only (FORBIDDEN_ROW). Module: auth-and-rbac (#4).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_User_Create
    @Username           NVARCHAR(100),
    @PasswordHash       NVARCHAR(255),
    @DisplayName        NVARCHAR(255),
    @Email              NVARCHAR(255) = NULL,
    @RoleId             INT,
    @MustChangePassword BIT = 1,
    @ActorUserId        INT,
    @IpAddress          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can manage users', 1;

    SET @Username = LTRIM(RTRIM(@Username));
    SET @DisplayName = LTRIM(RTRIM(@DisplayName));

    IF @Username IS NULL OR @Username = N''
        THROW 50004, N'VALIDATION:Username is required', 1;
    IF @PasswordHash IS NULL OR LTRIM(RTRIM(@PasswordHash)) = N''
        THROW 50004, N'VALIDATION:PasswordHash is required', 1;
    IF @DisplayName IS NULL OR @DisplayName = N''
        THROW 50004, N'VALIDATION:DisplayName is required', 1;
    IF NOT EXISTS (SELECT 1 FROM auth.Role WHERE RoleId = @RoleId)
        THROW 50004, N'VALIDATION:Unknown role', 1;

    BEGIN TRAN;

    IF EXISTS (SELECT 1 FROM auth.[User] WITH (UPDLOCK, HOLDLOCK) WHERE Username = @Username AND IsDeleted = 0)
    BEGIN
        ROLLBACK;
        THROW 50005, N'DUPLICATE:Username is already taken', 1;
    END;

    INSERT INTO auth.[User] (Username, PasswordHash, DisplayName, Email, RoleId, MustChangePassword, CreatedBy)
    VALUES (@Username, @PasswordHash, @DisplayName, @Email, @RoleId, @MustChangePassword, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    -- ADR-0089: every account has its person in the directory. A person already there under the
    -- same email (added before they had an account) becomes this account's person.
    DECLARE @PersonId INT = (SELECT TOP (1) PersonId FROM app.Person
                             WHERE IsDeleted = 0 AND UserId IS NULL
                               AND @Email IS NOT NULL AND Email = @Email);
    IF @PersonId IS NOT NULL
        UPDATE app.Person SET UserId = @Id, DisplayName = @DisplayName,
               UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
        WHERE PersonId = @PersonId;
    ELSE
        INSERT INTO app.Person (DisplayName, Email, UserId, CreatedBy)
        VALUES (@DisplayName,
                CASE WHEN EXISTS (SELECT 1 FROM app.Person WHERE Email = @Email AND IsDeleted = 0)
                     THEN NULL ELSE @Email END,
                @Id, @ActorUserId);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson, IpAddress)
    VALUES (@ActorUserId, N'Create', N'auth.User', CAST(@Id AS NVARCHAR(64)),
            (SELECT UserId, Username, DisplayName, Email, RoleId, IsActive, MustChangePassword
             FROM auth.[User] WHERE UserId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @IpAddress);

    COMMIT;

    SELECT UserId, Username, DisplayName, Email, RoleId, IsActive, MustChangePassword,
           FailedLoginCount, LockedUntilUtc, SessionVersion,
           CreatedAtUtc, UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM auth.[User]
    WHERE UserId = @Id;
END;
GO
