-- usp_RiskIssue_AssertAccess — the access check for a risk or issue's attachment procs (ADR-0091):
-- the record must be live in a live project; an Internal record is hidden (404) from a reader
-- who may not see Internal records; then dbo.usp_Project_AssertAccess decides the level
-- and applies the per-person override for @Permission.
-- THROW 50001 NOT_FOUND | 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RiskIssue_AssertAccess
    @RiskIssueId     INT,
    @ActorUserId     INT,
    @MinLevel        NVARCHAR(20),
    @Permission      NVARCHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ProjectId INT, @VisibilityScope VARCHAR(10);
    SELECT @ProjectId = x.ProjectId, @VisibilityScope = x.VisibilityScope
    FROM app.RiskIssue AS x
    JOIN app.Project AS p ON p.ProjectId = x.ProjectId AND p.IsDeleted = 0
    WHERE x.RiskIssueId = @RiskIssueId AND x.IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Risk or issue not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Risk or issue not found', 1;

    EXEC dbo.usp_Project_AssertAccess
        @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
        @MinLevel = @MinLevel, @AllowProjectless = 0, @Permission = @Permission;
END;
GO
