-- usp_LicenceKept_Get — whether this database was in use before the app checked its licence
-- (internal schema: not executable by app_executor / pm_web; only the desktop app asks).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_LicenceKept_Get
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM app.LicenceKept) THEN 1 ELSE 0 END AS BIT) AS Kept;
END;
GO
