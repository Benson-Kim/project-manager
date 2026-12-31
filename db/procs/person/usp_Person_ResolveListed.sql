-- internal.usp_Person_ResolveListed — who the name on a row of a saved list
-- is, under the shared rule (internal.usp_Person_AssertPick). The name is never changed here.
-- An id a row of the list already holds stays while the name sent with it is nobody else's:
-- the editor drops the id as soon as the name is typed over, and a rename may have rewritten the
-- stored name since the editor loaded it.
-- Module: people.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Person_ResolveListed
    @PersonId       INT = NULL OUTPUT,
    @Name           NVARCHAR(255),
    @StoredPersonId INT,
    @StoredText     NVARCHAR(255),
    @IdHeld         BIT,
    @ActorUserId    INT,
    @KeepAmbiguous  BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    IF @IdHeld = 1
       AND NOT EXISTS (SELECT 1 FROM app.Person AS p
                       CROSS APPLY dbo.ufn_Person_NameKey(@Name) AS k
                       WHERE p.NameKey = k.NameKey AND p.IsDeleted = 0 AND p.PersonId <> @PersonId)
        RETURN;

    DECLARE @Text NVARCHAR(MAX) = @Name;
    EXEC internal.usp_Person_AssertPick @PersonId = @PersonId OUTPUT, @Text = @Text OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @StoredPersonId, @StoredText = @StoredText,
         @KeepAmbiguous = @KeepAmbiguous, @KeepText = 1;
END;
GO
