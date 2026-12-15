-- usp_Requirement_AssertAccess — the access check for a requirement's attachment procs (ADR-0091):
-- the record must be live in a live project; then dbo.usp_Project_AssertAccess decides the level
-- and applies the per-person override for @Permission.
-- THROW 50001 NOT_FOUND | 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Requirement_AssertAccess
    @RequirementId   INT,
    @ActorUserId     INT,
    @MinLevel        NVARCHAR(20),
    @Permission      NVARCHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = x.ProjectId
    FROM app.Requirement AS x
    JOIN app.Project AS p ON p.ProjectId = x.ProjectId AND p.IsDeleted = 0
    WHERE x.RequirementId = @RequirementId AND x.IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Requirement not found', 1;

    EXEC dbo.usp_Project_AssertAccess
        @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
        @MinLevel = @MinLevel, @AllowProjectless = 0, @Permission = @Permission;
END;
GO
