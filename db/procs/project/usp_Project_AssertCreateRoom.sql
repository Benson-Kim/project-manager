-- usp_Project_AssertCreateRoom — the one gate every way of making a project passes (usp_Project_Create,
-- usp_Project_Clone): a non-Admin creator takes their own creation lock, then may hold at most 200
-- live projects they created (dbo.ufn_Project_CreateRoom). An Admin is not limited.
-- Internal: runs inside the creating proc's transaction (the lock is owned by it); it refuses to
-- run outside one (THROW 50004 VALIDATION). THROW 50007 LIMIT_REACHED at the limit, 50999 INTERNAL when the lock is busy.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Project_AssertCreateRoom
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:A project is created inside its own save', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole = N'Admin'
        RETURN;

    DECLARE @CreateBucket NVARCHAR(64) = N'project-create:' + CAST(@ActorUserId AS NVARCHAR(12));
    DECLARE @CreateLock INT;
    EXEC @CreateLock = sp_getapplock @Resource = @CreateBucket, @LockMode = 'Exclusive',
                                     @LockOwner = 'Transaction', @LockTimeout = 15000;
    IF @CreateLock < 0
        THROW 50999, N'INTERNAL:Project creation lock is busy', 1;

    IF EXISTS (SELECT 1 FROM dbo.ufn_Project_CreateRoom(@ActorRole, @ActorUserId) WHERE HasRoom = 0)
        THROW 50007, N'LIMIT_REACHED:Active project limit reached', 1;
END;
GO
