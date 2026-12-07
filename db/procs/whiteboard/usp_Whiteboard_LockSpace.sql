-- usp_Whiteboard_LockSpace — holds one space's whiteboard names while a write checks them.
-- Internal: usp_Whiteboard_Create and _Rename call it after their own access check, inside their
--   transaction, so two writes in one space cannot pass usp_Whiteboard_AssertName together. It
--   asserts no access itself and is named in EXEMPT in src/tests/proc-access-levels.test.ts.
-- A space is one project, or the shared space (@ProjectId NULL, migration 109), which has no project
--   row to lock — hence an application lock rather than UPDLOCK on app.Project.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_LockSpace
    @ProjectId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:Whiteboard names are only locked inside a whiteboard write', 1;

    DECLARE @Resource NVARCHAR(64) =
        CONCAT(N'wb:name:', ISNULL(CAST(@ProjectId AS NVARCHAR(12)), N'none'));
    DECLARE @LockRes INT;
    EXEC @LockRes = sp_getapplock @Resource = @Resource, @LockMode = 'Exclusive',
                                  @LockOwner = 'Transaction', @LockTimeout = 10000;
    IF @LockRes < 0
        THROW 50999, N'INTERNAL:Whiteboard lock busy', 1;
END;
GO
