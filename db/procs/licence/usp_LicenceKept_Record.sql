-- usp_LicenceKept_Record — marks a database in use, under the rule of the migration that made the
-- table: an account exists and no licence was ever written here (internal schema: not executable by
-- app_executor / pm_web).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_LicenceKept_Record
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    IF NOT EXISTS (SELECT 1 FROM app.LicenceKept WITH (UPDLOCK, HOLDLOCK))
       AND EXISTS (SELECT 1 FROM auth.[User])
       AND NOT EXISTS (SELECT 1 FROM app.LicenceState WHERE JSON_QUERY(State, '$.licence') IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM app.LicenceUserState
                        WHERE JSON_QUERY(State, '$.usage') IS NOT NULL
                           OR JSON_VALUE(State, '$.stateMac') IS NOT NULL)
        INSERT app.LicenceKept (KeptId) VALUES (1);

    COMMIT;
END;
GO
