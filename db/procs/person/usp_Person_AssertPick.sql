-- usp_Person_AssertPick — one "who" field of a register row: a person from the directory, or a
-- name typed for someone the directory does not hold, never both (ADR-0083, the one-of CHECKs of
-- migration 134). With @PersonId set, the person must be in the directory (a person who has left
-- is still accepted, so an old record keeps its owner) and @Text comes back NULL; a typed name
-- beside it is VALIDATION 50004. Without @PersonId, @Text is returned as given.
-- Internal: called by the register writers after their own access check. Reads only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_AssertPick
    @PersonId INT,
    @Text     NVARCHAR(MAX) OUTPUT
AS
BEGIN
    SET NOCOUNT ON;

    IF @PersonId IS NULL
        RETURN;

    IF NULLIF(LTRIM(RTRIM(@Text)), N'') IS NOT NULL
        THROW 50004, N'VALIDATION:Pick a person or type a name, not both', 1;

    IF NOT EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @PersonId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Choose someone from the people directory', 1;

    SET @Text = NULL;
END;
GO
