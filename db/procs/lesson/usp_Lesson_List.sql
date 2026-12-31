-- usp_Lesson_List — paged/filtered list of a project's lessons per ADR-0016.
--   Search columns: EventText, Recommendations, LoggedBy and the owner of the action.
--   Sort whitelist: DateLogged, LoggedBy, Audience, Polarity, ActionStatus.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); a cross-project read (@ProjectId NULL) returns only rows of projects the
--   actor is assigned to (Admin sees all) and whose governance no per-person
--   override hides (dbo.ufn_Permission_CanRead). LIKE wildcards in @Search are escaped.
-- ActorAccess (ADR-0023) and ActorGrants / ActorRevokes (ADR-0024) of 'governance'.
-- Entity app.Lesson (migration 120). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Lesson_List
    @ActorUserId  INT,
    @ProjectId    INT           = NULL,
    @Search       NVARCHAR(100) = NULL,
    @SortBy       NVARCHAR(50)  = NULL,
    @SortDir      VARCHAR(4)    = 'asc',
    @Page         INT           = 1,
    @PageSize     INT           = 25,
    @Audience     NVARCHAR(30)  = NULL,
    @Polarity     NVARCHAR(20)  = NULL,
    @ActionStatus NVARCHAR(30)  = NULL,
    @StageId      INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @SortDir  = CASE WHEN LOWER(@SortDir) = 'desc' THEN 'desc' ELSE 'asc' END;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'governance:read';

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT l.LessonId,
           l.[ProjectId],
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
           r.[Description] AS RiskIssueDescription,
           l.Recommendations,
           l.ActionOwner,
           l.ActionStatus,
           l.CreatedAtUtc,
           l.UpdatedAtUtc,
           CAST(l.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER (),
           l.ActionOwnerPersonId,
           l.LoggedByPersonId
    FROM app.Lesson l
    LEFT JOIN app.ProjectStage s ON s.StageId = l.StageId AND s.IsDeleted = 0
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = l.RiskIssueId AND r.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, l.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, l.ProjectId, N'governance') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, l.ProjectId, N'governance') ov
    WHERE l.IsDeleted = 0
      AND (@ProjectId IS NULL OR l.ProjectId = @ProjectId)
      AND (@Audience IS NULL OR l.Audience = @Audience)
      AND (@Polarity IS NULL OR l.Polarity = @Polarity)
      AND (@ActionStatus IS NULL OR l.ActionStatus = @ActionStatus)
      AND (@StageId IS NULL OR l.StageId = @StageId)
      AND (@Search IS NULL OR l.EventText LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR l.Recommendations LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR l.LoggedBy LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR l.ActionOwner LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
    ORDER BY
        CASE WHEN @SortBy = N'DateLogged' AND @SortDir = 'asc'  THEN l.DateLogged END ASC,
        CASE WHEN @SortBy = N'DateLogged' AND @SortDir = 'desc' THEN l.DateLogged END DESC,
        CASE WHEN @SortBy = N'LoggedBy' AND @SortDir = 'asc'  THEN l.LoggedBy END ASC,
        CASE WHEN @SortBy = N'LoggedBy' AND @SortDir = 'desc' THEN l.LoggedBy END DESC,
        CASE WHEN @SortBy = N'Audience' AND @SortDir = 'asc'  THEN l.Audience END ASC,
        CASE WHEN @SortBy = N'Audience' AND @SortDir = 'desc' THEN l.Audience END DESC,
        CASE WHEN @SortBy = N'Polarity' AND @SortDir = 'asc'  THEN l.Polarity END ASC,
        CASE WHEN @SortBy = N'Polarity' AND @SortDir = 'desc' THEN l.Polarity END DESC,
        CASE WHEN @SortBy = N'ActionStatus' AND @SortDir = 'asc'  THEN l.ActionStatus END ASC,
        CASE WHEN @SortBy = N'ActionStatus' AND @SortDir = 'desc' THEN l.ActionStatus END DESC,
        l.LessonId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
