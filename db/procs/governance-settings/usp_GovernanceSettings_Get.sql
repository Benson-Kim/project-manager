-- usp_GovernanceSettings_Get — the one row of workspace governance settings (SettingsId = 1).
-- App-wide settings rather than any project's rows, so any signed-in account reads them: the
--   document numbering pattern and the footer notice travel with every governance document, and
--   the default mode decides what a newly created project starts as.
-- Returns the row, creating it with its neutral defaults if migration 116 has not been run against
--   a workspace that already has the table but no row.
-- Entity app.GovernanceSettings. Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceSettings_Get
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole IS NULL
        THROW 50003, N'FORBIDDEN_ROW:Sign in to read the governance settings', 1;

    IF NOT EXISTS (SELECT 1 FROM app.GovernanceSettings WHERE SettingsId = 1)
        INSERT INTO app.GovernanceSettings (SettingsId) VALUES (1);

    SELECT SettingsId,
           DefaultGovernanceMode,
           DocumentPrefix,
           DocumentNumberPattern,
           DocumentLinkBase,
           ReportFooterNotice,
           IncludeOverviewAdviceByDefault,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.GovernanceSettings
    WHERE SettingsId = 1;
END;
GO
