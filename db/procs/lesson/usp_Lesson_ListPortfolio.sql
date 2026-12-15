-- usp_Lesson_ListPortfolio — the cross-project lessons library behind /reports.
--   Returns lessons from every project the actor can reach, newest first, so a project starting up
--   can read what earlier projects learned. There is no @ProjectId: the actor's access decides the
--   rows, and a project the actor cannot reach contributes nothing.
--   Search columns: EventText, Recommendations, LoggedBy and the project name.
-- Row-level access: dbo.ufn_AccessLevel_Resolve per row, and dbo.ufn_Permission_CanRead so a
--   per-person override can hide a project's governance; Admin sees all. LIKE wildcards escaped.
-- Entity app.Lesson (migration 120). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Lesson_ListPortfolio
    @ActorUserId INT,
    @Search      NVARCHAR(100) = NULL,
    @Page        INT           = 1,
    @PageSize    INT           = 25,
    @Audience    NVARCHAR(30)  = NULL,
    @Polarity    NVARCHAR(20)  = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT l.LessonId,
           l.[ProjectId],
           p.ProjectName,
           l.StageId,
           s.[Name] AS StageName,
           l.DateLogged,
           l.LoggedBy,
           l.Audience,
           l.Polarity,
           l.EventText,
           l.EffectText,
           l.CausesTrigger,
           l.EarlyWarnings,
           l.IdentifiedAsRisk,
           l.RiskIssueId,
           l.Recommendations,
           l.ActionOwner,
           l.ActionStatus,
           l.CreatedAtUtc,
           l.UpdatedAtUtc,
           CAST(l.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           TotalCount = COUNT(*) OVER ()
    FROM app.Lesson l
    INNER JOIN app.Project p ON p.ProjectId = l.ProjectId AND p.IsDeleted = 0
    LEFT JOIN app.ProjectStage s ON s.StageId = l.StageId AND s.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, l.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, l.ProjectId, N'governance') cr
    WHERE l.IsDeleted = 0
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND (@Audience IS NULL OR l.Audience = @Audience)
      AND (@Polarity IS NULL OR l.Polarity = @Polarity)
      AND (@Search IS NULL OR l.EventText LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR l.Recommendations LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR l.LoggedBy LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR p.ProjectName LIKE N'%' + @Search + N'%' ESCAPE N'\')
    ORDER BY l.DateLogged DESC, l.LessonId DESC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
