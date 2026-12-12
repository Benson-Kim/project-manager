-- usp_FileAttachment_RecordSweepAudit — append an audit row summarizing one
-- completed orphan file sweep (manual admin action, scheduled web endpoint,
-- or desktop idle sweep).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FileAttachment_RecordSweepAudit
    @DeletedCount     INT,
    @KeptCount        INT,
    @TempDeletedCount INT,
    @Source           NVARCHAR(32) = N'action',
    @ActorUserId      INT          = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @DeletedCount IS NULL OR @DeletedCount < 0
       OR @KeptCount IS NULL OR @KeptCount < 0
       OR @TempDeletedCount IS NULL OR @TempDeletedCount < 0
        THROW 50004, N'VALIDATION:Sweep counts must be non-negative', 1;

    IF @Source IS NULL OR @Source NOT IN (N'action', N'scheduled', N'desktop')
        THROW 50004, N'VALIDATION:Unsupported sweep audit source', 1;

    IF @ActorUserId IS NOT NULL OR @Source = N'action'
    BEGIN
        DECLARE @ActorRole NVARCHAR(50);
        EXEC dbo.usp_User_GetActorRole
            @UserId = @ActorUserId,
            @Role   = @ActorRole OUTPUT;
        IF @ActorRole <> N'Admin'
            THROW 50003, N'FORBIDDEN:Admin access required', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (
        @ActorUserId,
        N'Sweep',
        N'app.FileAttachment',
        N'files-root',
        NULL,
        (
            SELECT @Source AS [Source],
                   @DeletedCount AS DeletedCount,
                   @KeptCount AS KeptCount,
                   @TempDeletedCount AS TempDeletedCount
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER
        )
    );
END;
GO
