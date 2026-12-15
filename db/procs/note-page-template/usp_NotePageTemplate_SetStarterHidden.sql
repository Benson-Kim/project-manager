-- usp_NotePageTemplate_SetStarterHidden — take a built-in starter out of the actor's own Insert
-- menu, or put it back (@Hidden = 0) (ADR-0093). The starters themselves live in the application;
-- this keeps only which ones each person hid, keyed by the session's own user id, so nobody changes
-- another person's menu. A key is 1 to 40 lowercase letters, digits and hyphens; at most 50 hidden
-- per person. Hiding twice, or showing one that was never hidden, changes nothing. Audited.
-- Answers with the actor's hidden starter keys (StarterKey), as set 2 of usp_NotePageTemplate_List.
-- THROW 50004 VALIDATION, 50006 QUOTA_EXCEEDED.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageTemplate_SetStarterHidden
    @ActorUserId INT,
    @StarterKey  NVARCHAR(80),
    @Hidden      BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @StarterKey IS NULL OR LEN(@StarterKey) NOT BETWEEN 1 AND 40
       OR DATALENGTH(@StarterKey) <> LEN(@StarterKey) * 2
       OR PATINDEX(N'%[^-a-z0-9]%', @StarterKey COLLATE Latin1_General_BIN2) > 0
        THROW 50004, N'VALIDATION:Unknown starter template', 1;

    SET @Hidden = ISNULL(@Hidden, 1);

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @Was BIT = CASE WHEN EXISTS (
        SELECT 1 FROM app.NotePageTemplateHiddenStarter WITH (UPDLOCK, HOLDLOCK)
        WHERE UserId = @ActorUserId AND StarterKey = @StarterKey) THEN 1 ELSE 0 END;

    IF @Hidden = 1 AND @Was = 0
    BEGIN
        IF (SELECT COUNT(*) FROM app.NotePageTemplateHiddenStarter WITH (UPDLOCK, HOLDLOCK)
            WHERE UserId = @ActorUserId) >= 50
            THROW 50006, N'QUOTA_EXCEEDED:At most 50 starters can be hidden', 1;

        INSERT INTO app.NotePageTemplateHiddenStarter (UserId, StarterKey)
        VALUES (@ActorUserId, @StarterKey);
    END
    ELSE IF @Hidden = 0 AND @Was = 1
        DELETE FROM app.NotePageTemplateHiddenStarter
        WHERE UserId = @ActorUserId AND StarterKey = @StarterKey;

    IF @Hidden <> @Was
        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        VALUES (@ActorUserId, NULL, N'Update', N'app.NotePageTemplateHiddenStarter',
                CAST(@ActorUserId AS NVARCHAR(64)), @StarterKey,
                (SELECT @StarterKey AS StarterKey, @Was AS Hidden FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
                (SELECT @StarterKey AS StarterKey, @Hidden AS Hidden FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT h.StarterKey
    FROM app.NotePageTemplateHiddenStarter AS h
    WHERE h.UserId = @ActorUserId
    ORDER BY h.StarterKey;
END;
GO
