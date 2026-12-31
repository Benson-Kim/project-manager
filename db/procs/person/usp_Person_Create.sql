-- usp_Person_Create — add someone to the people directory (ADR-0083), with or without a sign-in.
-- Access: an Admin, or anyone who is a Manager on at least one live project (they add the people
-- they assign work to), sets every detail. Anyone else may add a name and email only, from a
-- picker (@ReuseByName = 1, ADR-0089), so a to-do can be assigned to someone not yet listed.
-- @ReuseByName = 1 returns a live person of the same name (and no other email) instead of adding
-- a second one. Only an Admin sets an hourly rate; anyone else's is ignored, as only an Admin can
-- read it back.
-- THROW 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50005 DUPLICATE (a live person holds the email).
-- One audit row for a new person. Returns PersonId, RowVer.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_Create
    @ActorUserId        INT,
    @DisplayName        NVARCHAR(200),
    @Email              NVARCHAR(320) = NULL,
    @IsExternal         BIT = 0,
    @RoleTitle          NVARCHAR(100) = NULL,
    @Department         NVARCHAR(100) = NULL,
    @DefaultWeeklyHours DECIMAL(5, 2) = NULL,
    @DefaultHourlyRate  DECIMAL(12, 2) = NULL,
    @ReuseByName        BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @CanDetail BIT = CASE
        WHEN @ActorRole = N'Admin' THEN 1
        WHEN EXISTS (SELECT 1 FROM app.ProjectAssignee AS pa
                     JOIN app.Project AS p ON p.ProjectId = pa.ProjectId AND p.IsDeleted = 0
                     CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, pa.ProjectId, 0) AS a
                     WHERE pa.UserId = @ActorUserId AND pa.IsDeleted = 0 AND a.AccessLevel = N'Manager') THEN 1
        ELSE 0 END;

    IF @CanDetail = 0 AND ISNULL(@ReuseByName, 0) = 0
        THROW 50003, N'FORBIDDEN_ROW:Only administrators and project managers can add people', 1;

    IF @CanDetail = 0
        SELECT @IsExternal = 0, @RoleTitle = NULL, @Department = NULL, @DefaultWeeklyHours = NULL;

    IF @ActorRole <> N'Admin'
        SET @DefaultHourlyRate = NULL;

    BEGIN TRAN;

    DECLARE @Id INT = NULL;
    IF ISNULL(@ReuseByName, 0) = 1
    BEGIN
        DECLARE @Name NVARCHAR(200) = NULLIF(LTRIM(RTRIM(@DisplayName)), N''),
                @Mail NVARCHAR(320) = NULLIF(LTRIM(RTRIM(@Email)), N'');
        IF @Mail IS NOT NULL
            SET @Id = (SELECT TOP (1) PersonId FROM app.Person WITH (UPDLOCK, HOLDLOCK)
                       WHERE IsDeleted = 0 AND Email = @Mail AND DisplayName = @Name
                       ORDER BY PersonId);
        IF @Id IS NULL
            SET @Id = (SELECT TOP (1) PersonId FROM app.Person WITH (UPDLOCK, HOLDLOCK)
                       WHERE IsDeleted = 0 AND DisplayName = @Name
                         AND (@Mail IS NULL OR Email IS NULL)
                       ORDER BY PersonId);
    END;

    IF @Id IS NULL
    BEGIN
        EXEC internal.usp_Person_AssertDetails
             @PersonId = NULL, @DisplayName = @DisplayName OUTPUT, @Email = @Email OUTPUT,
             @RoleTitle = @RoleTitle OUTPUT, @Department = @Department OUTPUT,
             @DefaultWeeklyHours = @DefaultWeeklyHours OUTPUT, @DefaultHourlyRate = @DefaultHourlyRate;

        INSERT INTO app.Person (DisplayName, Email, IsExternal, RoleTitle, Department,
                                DefaultWeeklyHours, DefaultHourlyRate, CreatedBy)
        VALUES (@DisplayName, @Email, ISNULL(@IsExternal, 0), @RoleTitle, @Department,
                @DefaultWeeklyHours, @DefaultHourlyRate, @ActorUserId);

        SET @Id = SCOPE_IDENTITY();
        EXEC internal.usp_Person_LinkNames @ActorUserId = @ActorUserId, @Name = @DisplayName;

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Create', N'app.Person', CAST(@Id AS NVARCHAR(64)), @DisplayName,
                (SELECT PersonId, DisplayName, Email, IsExternal, RoleTitle, Department, DefaultWeeklyHours,
                        DefaultHourlyRate
                 FROM app.Person WHERE PersonId = @Id
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));
    END;

    COMMIT;

    SELECT PersonId, CAST(RowVer AS BIGINT) AS RowVer FROM app.Person WHERE PersonId = @Id;
END;
GO
