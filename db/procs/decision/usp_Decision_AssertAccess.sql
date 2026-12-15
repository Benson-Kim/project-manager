-- usp_Decision_AssertAccess — the access check for a decision's attachment procs (ADR-0091):
-- the record must be live in a live project; then dbo.usp_Project_AssertAccess decides the level
-- and applies the per-person override for @Permission.
-- THROW 50001 NOT_FOUND | 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Decision_AssertAccess
    @DecisionId      INT,
    @ActorUserId     INT,
    @MinLevel        NVARCHAR(20),
    @Permission      NVARCHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = x.ProjectId
    FROM app.Decision AS x
    JOIN app.Project AS p ON p.ProjectId = x.ProjectId AND p.IsDeleted = 0
    WHERE x.DecisionId = @DecisionId AND x.IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Decision not found', 1;

    EXEC dbo.usp_Project_AssertAccess
        @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
        @MinLevel = @MinLevel, @AllowProjectless = 0, @Permission = @Permission;
END;
GO
