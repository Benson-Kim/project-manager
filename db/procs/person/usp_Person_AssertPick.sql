-- usp_Person_AssertPick — the one rule for a "who" field. Without @ActorUserId: a directory
-- person or a typed name, never both, and the name is returned as given.
-- With @ActorUserId (pass @PersonId and @Text as OUTPUT) a typed name that is one person's
-- becomes that person:
--   * a picked id must be one the actor sees in the directory, or the id the record holds;
--     other text beside an id wins over it;
--   * the record's person stays while its stored text comes back with that id or with none,
--     whatever that person is called by now. Retyping the same name therefore never unlinks:
--     no screen offers a name kept without its person;
--   * only active people match by name. Two the actor sees: a new name is refused, an
--     unchanged one is kept (@KeepAmbiguous keeps both, for imports). A namesake the actor
--     may not see leaves the text as it is, without saying why;
--   * an unchanged stored name never links to a person marked NameUnverified.
-- A linked person returns @Text NULL, or their name with @KeepText for columns holding both.
-- Internal: called by the register writers after their own access check. Reads only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_AssertPick
    @PersonId       INT = NULL OUTPUT,
    @Text           NVARCHAR(MAX) = NULL OUTPUT,
    @ActorUserId    INT = NULL,
    @StoredPersonId INT = NULL,
    @StoredText     NVARCHAR(MAX) = NULL,
    @KeepAmbiguous  BIT = 0,
    @KeepText       BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    IF @ActorUserId IS NULL
    BEGIN
        IF @PersonId IS NULL
            RETURN;
        IF NULLIF(LTRIM(RTRIM(@Text)), N'') IS NOT NULL
            THROW 50004, N'VALIDATION:Pick a person or type a name, not both', 1;
        IF NOT EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @PersonId AND IsDeleted = 0)
            THROW 50004, N'VALIDATION:Choose someone from the people directory', 1;
        SET @Text = NULL;
        RETURN;
    END;

    DECLARE @Key NVARCHAR(255) =
        (SELECT NameKey FROM dbo.ufn_Person_NameKey(LEFT(@Text, 400)));
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @Held BIT = CASE
        WHEN @Key <> N'' AND @StoredPersonId IS NOT NULL
             AND ISNULL(@PersonId, @StoredPersonId) = @StoredPersonId
             AND (SELECT NameKey FROM dbo.ufn_Person_NameKey(LEFT(@StoredText, 400))) = @Key
        THEN 1 ELSE 0 END;
    IF @Held = 1
        SET @PersonId = @StoredPersonId;

    IF @Held = 0 AND @PersonId IS NOT NULL AND @Key <> N''
       AND NOT EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @PersonId AND NameKey = @Key)
        SET @PersonId = NULL;

    IF @PersonId IS NULL AND @Key <> N''
       AND EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @StoredPersonId AND NameKey = @Key)
        SET @PersonId = @StoredPersonId;

    IF @PersonId IS NOT NULL
    BEGIN
        IF ISNULL(@StoredPersonId, 0) <> @PersonId
           AND NOT EXISTS (SELECT 1 FROM dbo.ufn_Person_Directory(@ActorRole, @ActorUserId)
                           WHERE PersonId = @PersonId)
            THROW 50004, N'VALIDATION:Choose someone from the people directory', 1;
    END
    ELSE
    BEGIN
        IF @Key IS NULL OR @Key = N''
            RETURN;

        DECLARE @Unchanged BIT = CASE WHEN @StoredPersonId IS NULL
            AND (SELECT NameKey FROM dbo.ufn_Person_NameKey(LEFT(@StoredText, 400))) = @Key
            THEN 1 ELSE 0 END;

        DECLARE @All INT, @Seen INT, @Match INT, @Unverified BIT;
        SELECT @All = COUNT(*),
               @Seen = COUNT(d.PersonId),
               @Match = MIN(d.PersonId),
               @Unverified = MAX(CAST(p.NameUnverified AS TINYINT))
        FROM app.Person AS p
        LEFT JOIN dbo.ufn_Person_Directory(@ActorRole, @ActorUserId) AS d ON d.PersonId = p.PersonId
        WHERE p.NameKey = @Key AND p.IsDeleted = 0 AND p.IsActive = 1;

        IF @All >= 2 AND @Seen = @All AND @Unchanged = 0 AND @KeepAmbiguous = 0
            THROW 50004, N'VALIDATION:Two people have that name. Pick one from the list.', 1;

        IF NOT (@All = 1 AND @Seen = 1 AND (@Unchanged = 0 OR @Unverified = 0))
            RETURN;

        SET @PersonId = @Match;
    END;

    SET @Text = CASE WHEN @KeepText = 1
                     THEN (SELECT DisplayName FROM app.Person WHERE PersonId = @PersonId) END;
END;
GO
