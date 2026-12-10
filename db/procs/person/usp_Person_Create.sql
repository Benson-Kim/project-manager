-- ADR-0085 §2.1: add someone to the directory (they need no account). Any signed-in person may;
-- a name already there is returned rather than added twice.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_Create
    @DisplayName NVARCHAR(255),
    @Email       NVARCHAR(255) = NULL,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @DisplayName = NULLIF(LTRIM(RTRIM(@DisplayName)), N'');
    SET @Email = NULLIF(LTRIM(RTRIM(@Email)), N'');
    IF @DisplayName IS NULL
        THROW 50004, N'VALIDATION:Give the person a name', 1;
    IF @Email IS NOT NULL AND (@Email NOT LIKE N'_%@_%._%' OR @Email LIKE N'% %')
        THROW 50004, N'VALIDATION:Check the email address', 1;

    BEGIN TRAN;

    DECLARE @Id INT = (SELECT TOP (1) PersonId FROM app.Person WITH (UPDLOCK, HOLDLOCK)
                       WHERE IsDeleted = 0 AND DisplayName = @DisplayName
                         AND (@Email IS NULL OR Email = @Email OR Email IS NULL)
                       ORDER BY PersonId);

    IF @Id IS NULL
    BEGIN
        IF @Email IS NOT NULL
           AND EXISTS (SELECT 1 FROM app.Person WHERE Email = @Email AND IsDeleted = 0)
            THROW 50004, N'VALIDATION:Someone else already has that email address', 1;

        INSERT INTO app.Person (DisplayName, Email, CreatedBy)
        VALUES (@DisplayName, @Email, @ActorUserId);
        SET @Id = SCOPE_IDENTITY();

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
        VALUES (@ActorUserId, N'Create', N'app.Person', CAST(@Id AS NVARCHAR(64)),
                (SELECT PersonId, DisplayName, Email FROM app.Person WHERE PersonId = @Id
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));
    END;

    COMMIT;

    SELECT p.PersonId, p.DisplayName, p.Email, p.UserId, p.IsActive,
           CAST(CASE WHEN p.UserId IS NULL AND (@ActorRole = N'Admin' OR p.CreatedBy = @ActorUserId)
                     THEN 1 ELSE 0 END AS BIT) AS CanEdit,
           cs.CanSet AS CanSetTimeOff,
           CAST(CASE WHEN p.UserId = @ActorUserId THEN 1 ELSE 0 END AS BIT) AS IsMe,
           CAST(p.RowVer AS BIGINT) AS RowVer
    FROM app.Person p
    CROSS APPLY dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, p.PersonId) cs
    WHERE p.PersonId = @Id;
END;
GO
