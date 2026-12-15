-- usp_Person_AssertDetails — the one check of a person's details for usp_Person_Create and
-- usp_Person_Update: trims them, refuses what the table would refuse with a message a person can
-- act on (THROW 50004), and refuses an email another live person already holds (THROW 50005,
-- read under a range lock so two saves cannot both take it).
-- Internal: never granted to the application; it refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_AssertDetails
    @PersonId           INT = NULL,
    @DisplayName        NVARCHAR(200) OUTPUT,
    @Email              NVARCHAR(320) OUTPUT,
    @RoleTitle          NVARCHAR(100) OUTPUT,
    @Department         NVARCHAR(100) OUTPUT,
    @DefaultWeeklyHours DECIMAL(5, 2) OUTPUT,
    @DefaultHourlyRate  DECIMAL(12, 2)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:A person is checked inside the save that changes them', 1;

    SET @DisplayName = NULLIF(LTRIM(RTRIM(@DisplayName)), N'');
    SET @Email = NULLIF(LTRIM(RTRIM(@Email)), N'');
    SET @RoleTitle = NULLIF(LTRIM(RTRIM(@RoleTitle)), N'');
    SET @Department = NULLIF(LTRIM(RTRIM(@Department)), N'');
    SET @DefaultWeeklyHours = ISNULL(@DefaultWeeklyHours, 40);

    IF @DisplayName IS NULL
        THROW 50004, N'VALIDATION:Enter the person''s name', 1;
    IF @DisplayName COLLATE Latin1_General_BIN2 LIKE N'%<[A-Za-z!/]%'
        THROW 50004, N'VALIDATION:Check the person''s name', 1;
    IF @Email IS NOT NULL AND (@Email NOT LIKE N'%_@_%' OR @Email LIKE N'% %')
        THROW 50004, N'VALIDATION:Check the email address', 1;
    IF @DefaultWeeklyHours < 0 OR @DefaultWeeklyHours > 168
        THROW 50004, N'VALIDATION:Weekly hours are between 0 and 168', 1;
    IF @DefaultHourlyRate < 0
        THROW 50004, N'VALIDATION:The hourly rate cannot be negative', 1;

    IF @Email IS NOT NULL
       AND EXISTS (SELECT 1 FROM app.Person WITH (UPDLOCK, HOLDLOCK)
                   WHERE Email = @Email AND IsDeleted = 0
                     AND (@PersonId IS NULL OR PersonId <> @PersonId))
        THROW 50005, N'DUPLICATE:Someone in the directory already has that email address', 1;
END;
GO
