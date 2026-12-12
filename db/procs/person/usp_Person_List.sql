-- usp_Person_List — the people directory (ADR-0083), filtered by name or email. What each actor
-- sees of it is dbo.ufn_Person_Directory: an external actor sees only the people of projects it
-- can open, and nobody's email but its own; the hourly rate is NULL unless the actor is an Admin.
-- Inactive people are left out unless @IncludeInactive = 1. At most 500 rows, by name.
-- CanEdit: a person without an account whom the actor added, or anyone for an Admin.
-- CanSetTimeOff: dbo.ufn_Person_CanSetTimeOff. IsMe: the actor's own person.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_List
    @ActorUserId     INT,
    @Search          NVARCHAR(200) = NULL,
    @IncludeInactive BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @Search = LEFT(NULLIF(LTRIM(RTRIM(@Search)), N''), 100);
    DECLARE @Escaped NVARCHAR(200) = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT TOP (500)
           d.PersonId, d.DisplayName, d.Email, d.UserId, d.IsActive, d.IsExternal, d.RoleTitle,
           d.Department, d.DefaultWeeklyHours, d.DefaultHourlyRate,
           CAST(CASE WHEN d.UserId IS NULL AND (@ActorRole = N'Admin' OR p.CreatedBy = @ActorUserId)
                     THEN 1 ELSE 0 END AS BIT) AS CanEdit,
           cs.CanSet AS CanSetTimeOff,
           CAST(CASE WHEN d.UserId = @ActorUserId THEN 1 ELSE 0 END AS BIT) AS IsMe,
           d.RowVer
    FROM dbo.ufn_Person_Directory(@ActorRole, @ActorUserId) AS d
    JOIN app.Person AS p ON p.PersonId = d.PersonId
    CROSS APPLY dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, d.PersonId) AS cs
    WHERE (ISNULL(@IncludeInactive, 0) = 1 OR d.IsActive = 1)
      AND (@Escaped IS NULL
           OR d.DisplayName LIKE N'%' + @Escaped + N'%' ESCAPE N'\'
           OR d.Email LIKE N'%' + @Escaped + N'%' ESCAPE N'\')
    ORDER BY d.DisplayName, d.PersonId;
END;
GO
