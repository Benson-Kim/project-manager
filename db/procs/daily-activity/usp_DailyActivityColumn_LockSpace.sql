-- usp_DailyActivityColumn_LockSpace — holds one space's daily activity column names while a write checks them.
-- Internal: the label and added-column write procs call it after their own access check, inside
--   their transaction, so two writes in one space cannot pass usp_DailyActivityColumn_AssertName together.
--   It asserts no access itself and is named in EXEMPT in src/tests/proc-access-levels.test.ts.
-- A space is one project, or the shared space of the records that belong to none (@ProjectId NULL,
--   migration 110), which has no project row to lock — hence an application lock rather than
--   UPDLOCK on app.Project.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityColumn_LockSpace
    @ProjectId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:Column names are only locked inside a column write', 1;

    DECLARE @Resource NVARCHAR(64) =
        CONCAT(N'da:cols:', ISNULL(CAST(@ProjectId AS NVARCHAR(12)), N'none'));
    DECLARE @LockRes INT;
    EXEC @LockRes = sp_getapplock @Resource = @Resource, @LockMode = 'Exclusive',
                                  @LockOwner = 'Transaction', @LockTimeout = 10000;
    IF @LockRes < 0
        THROW 50999, N'INTERNAL:Column lock busy', 1;
END;
GO
