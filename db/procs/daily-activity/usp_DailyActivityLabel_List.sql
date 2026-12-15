-- usp_DailyActivityLabel_List — the project's own names for built-in register columns (ADR-0067).
-- Row-level access: the project must be accessible at Viewer.
-- @ProjectId NULL is the shared space: the records that belong to no project (migration 110).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityLabel_List
    @ProjectId   INT = NULL,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'daily-activities:read', @AllowProjectless = 1;

    SELECT ColumnKey, Label, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.DailyActivityLabel
    WHERE ISNULL(ProjectId, 0) = ISNULL(@ProjectId, 0)
    ORDER BY ColumnKey;
END;
GO
