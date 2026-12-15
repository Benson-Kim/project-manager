-- usp_DailyActivityLabel_Clear — give a built-in register column its default name back (ADR-0067).
--   Deletes only the label row; nothing else is touched.
-- Access: Contributor + daily-activities:update. A stale @RowVer answers 409. Audits the name removed.
-- @ProjectId NULL is the shared space: the records that belong to no project (migration 110).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityLabel_Clear
    @ProjectId   INT = NULL,
    @ColumnKey   VARCHAR(64),
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'daily-activities:update', @AllowProjectless = 1;

    BEGIN TRAN;

    DECLARE @Old NVARCHAR(80);
    SELECT @Old = Label FROM app.DailyActivityLabel WITH (UPDLOCK, HOLDLOCK)
    WHERE ISNULL(ProjectId, 0) = ISNULL(@ProjectId, 0) AND ColumnKey = @ColumnKey;
    IF @Old IS NULL
        THROW 50001, N'NOT_FOUND:This column already has its default name', 1;

    DELETE FROM app.DailyActivityLabel
    WHERE ISNULL(ProjectId, 0) = ISNULL(@ProjectId, 0) AND ColumnKey = @ColumnKey AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Someone else renamed this column', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @ProjectId, N'Clear', N'app.DailyActivityLabel',
            ISNULL(CAST(@ProjectId AS NVARCHAR(30)), N'none') + N':' + @ColumnKey,
            NULLIF(LEFT(@Old, 255), N''),
            (SELECT @Old AS label FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;
END;
GO
