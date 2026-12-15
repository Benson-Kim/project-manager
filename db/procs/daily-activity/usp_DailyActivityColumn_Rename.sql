-- usp_DailyActivityColumn_Rename — rename a column the project added (ADR-0067). Its values are keyed
--   by the column's id, so they stay exactly where they are.
-- Access: Contributor + daily-activities:update. A stale @RowVer answers 409. Audits old and new name.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityColumn_Rename
    @DailyActivityColumnId INT,
    @Name                NVARCHAR(200),
    @RowVer              BIGINT,
    @BuiltInJson         NVARCHAR(MAX),
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @CurrentVer BIGINT, @Old NVARCHAR(80);
    SELECT @Found = 1, @ProjectId = ProjectId, @CurrentVer = CAST(RowVer AS BIGINT), @Old = Name
    FROM app.DailyActivityColumn WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Column not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'daily-activities:update', @AllowProjectless = 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    SET @Name = TRIM(@Name);

    BEGIN TRAN;

    EXEC dbo.usp_DailyActivityColumn_LockSpace @ProjectId = @ProjectId;

    EXEC dbo.usp_DailyActivityColumn_AssertName
         @ProjectId = @ProjectId, @Name = @Name, @BuiltInJson = @BuiltInJson,
         @ExceptColumnId = @DailyActivityColumnId;

    UPDATE app.DailyActivityColumn SET Name = @Name, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Someone else changed this column', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Rename', N'app.DailyActivityColumn', CAST(@DailyActivityColumnId AS NVARCHAR(64)),
            NULLIF(LEFT(@Name, 255), N''),
            (SELECT @Old AS name FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            (SELECT @Name AS name FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT DailyActivityColumnId, Name, Kind, SortOrder, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.DailyActivityColumn WHERE DailyActivityColumnId = @DailyActivityColumnId;
END;
GO
