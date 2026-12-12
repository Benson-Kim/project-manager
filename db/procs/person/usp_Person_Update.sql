-- ADR-0089 §2.1: rename someone, change their email, or mark them inactive (kept on old to-dos,
-- left out of pickers). An Admin, or whoever added them. An account's person follows the account.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_Update
    @PersonId    INT,
    @DisplayName NVARCHAR(255),
    @Email       NVARCHAR(255) = NULL,
    @IsActive    BIT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @UserId INT, @CreatedBy INT;
    SELECT @UserId = UserId, @CreatedBy = CreatedBy
    FROM app.Person WHERE PersonId = @PersonId AND IsDeleted = 0;
    IF @CreatedBy IS NULL
        THROW 50001, N'NOT_FOUND:That person is no longer in the list', 1;
    IF @UserId IS NOT NULL
        THROW 50003, N'FORBIDDEN_ROW:This person has an account; change them under Users', 1;
    IF @ActorRole <> N'Admin' AND @CreatedBy <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:Only an administrator or whoever added them can change them', 1;

    SET @DisplayName = NULLIF(LTRIM(RTRIM(@DisplayName)), N'');
    SET @Email = NULLIF(LTRIM(RTRIM(@Email)), N'');
    IF @DisplayName IS NULL
        THROW 50004, N'VALIDATION:Give the person a name', 1;
    IF @Email IS NOT NULL AND (@Email NOT LIKE N'_%@_%._%' OR @Email LIKE N'% %')
        THROW 50004, N'VALIDATION:Check the email address', 1;
    IF @Email IS NOT NULL AND EXISTS (SELECT 1 FROM app.Person
                                      WHERE Email = @Email AND IsDeleted = 0 AND PersonId <> @PersonId)
        THROW 50004, N'VALIDATION:Someone else already has that email address', 1;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) = (SELECT PersonId, DisplayName, Email, IsActive
                                     FROM app.Person WHERE PersonId = @PersonId
                                     FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    UPDATE app.Person
    SET DisplayName = @DisplayName, Email = @Email, IsActive = @IsActive,
        UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE PersonId = @PersonId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONCURRENCY:This person changed in another window. Open them again', 1;
    END;

    -- Their to-dos show the new name.
    UPDATE app.TodoItem SET Assignee = @DisplayName
    WHERE AssigneePersonId = @PersonId AND IsDeleted = 0 AND Assignee <> @DisplayName;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.Person', CAST(@PersonId AS NVARCHAR(64)), @Before,
            (SELECT PersonId, DisplayName, Email, IsActive FROM app.Person WHERE PersonId = @PersonId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    SELECT p.PersonId, p.DisplayName, p.Email, p.UserId, p.IsActive,
           CAST(1 AS BIT) AS CanEdit,
           cs.CanSet AS CanSetTimeOff,
           CAST(CASE WHEN p.UserId = @ActorUserId THEN 1 ELSE 0 END AS BIT) AS IsMe,
           CAST(p.RowVer AS BIGINT) AS RowVer
    FROM app.Person p
    CROSS APPLY dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, p.PersonId) cs
    WHERE p.PersonId = @PersonId;
END;
GO
