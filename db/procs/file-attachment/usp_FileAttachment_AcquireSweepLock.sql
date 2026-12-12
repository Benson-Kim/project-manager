-- usp_FileAttachment_AcquireSweepLock — serialize orphan file sweeps across
-- desktop Fast-User-Switching sessions and server requests using an exclusive
-- transaction-scoped SQL application lock (sp_getapplock @Resource = N'file-sweep').
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FileAttachment_AcquireSweepLock
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:Sweep lock requires an active transaction', 1;

    DECLARE @Lock INT;
    EXEC @Lock = sp_getapplock @Resource = N'file-sweep', @LockMode = N'Exclusive',
                               @LockOwner = N'Transaction', @LockTimeout = 0;
    IF @Lock < 0
        THROW 50002, N'CONFLICT:Orphan file sweep already in progress', 1;
END;
GO
