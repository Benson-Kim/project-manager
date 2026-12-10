-- ADR-0085 §2.1: the people directory, for pickers and the People list. Every signed-in person
-- reads it (a name is not a secret within the team). CanEdit: the person may be renamed or
-- removed here (an account's person follows the account, edited under Users).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_List
    @ActorUserId     INT,
    @Search          NVARCHAR(100) = NULL,
    @IncludeInactive BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    -- LIKE wildcards in @Search are escaped (\ first, then %, _, [) (ADR-0016).
    DECLARE @Escaped NVARCHAR(200) =
        REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT TOP (500)
           p.PersonId, p.DisplayName, p.Email, p.UserId, p.IsActive,
           CAST(CASE WHEN p.UserId IS NULL AND (@ActorRole = N'Admin' OR p.CreatedBy = @ActorUserId)
                     THEN 1 ELSE 0 END AS BIT) AS CanEdit,
           cs.CanSet AS CanSetTimeOff,
           CAST(CASE WHEN p.UserId = @ActorUserId THEN 1 ELSE 0 END AS BIT) AS IsMe,
           CAST(p.RowVer AS BIGINT) AS RowVer
    FROM app.Person p
    CROSS APPLY dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, p.PersonId) cs
    WHERE p.IsDeleted = 0
      AND (@IncludeInactive = 1 OR p.IsActive = 1)
      AND (@Search IS NULL
           OR p.DisplayName LIKE N'%' + @Escaped + N'%' ESCAPE N'\'
           OR p.Email LIKE N'%' + @Escaped + N'%' ESCAPE N'\')
    ORDER BY p.DisplayName, p.PersonId;
END;
GO
