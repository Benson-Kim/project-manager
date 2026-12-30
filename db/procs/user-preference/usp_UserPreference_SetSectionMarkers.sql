-- Upserts whether the signed-in user's project menu shows page markers (migration 158). The
-- caller passes the session's user id only, so a user can never change someone else's settings.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_UserPreference_SetSectionMarkers
    @ActorUserId        INT,
    @ShowSectionMarkers BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF @ShowSectionMarkers IS NULL
        THROW 50004, N'VALIDATION:Choose whether to show the markers', 1;

    MERGE app.UserPreference WITH (HOLDLOCK) AS target
    USING (SELECT @ActorUserId AS UserId) AS source
        ON target.UserId = source.UserId
    WHEN MATCHED THEN
        UPDATE SET ShowSectionMarkers = @ShowSectionMarkers, UpdatedAtUtc = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
        INSERT (UserId, ShowSectionMarkers)
        VALUES (@ActorUserId, @ShowSectionMarkers);
END;
GO
