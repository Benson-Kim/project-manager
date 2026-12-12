-- usp_DailyActivity_List — paged/filtered list per ADR-0016. Search columns: Task, Requester, MyActivity.
-- Filter params: @ActivityStatusId (exact match), @TaskType (exact match), @WithoutProject (1 = only
--   project-less activities; the cross-project page's "No project" filter).
-- Sort whitelist: RequestDate, ActivityDate, Status, CompleteDate.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); cross-project reads (@ProjectId NULL) return only the rows the actor has
--   an access level on (dbo.ufn_AccessLevel_Resolve: assigned projects plus project-less rows; Admin
--   sees all). LIKE wildcards in @Search are escaped.
-- Extra columns for the datasheet (ADR-0023): ActivityStatus (the status option's label, live or
--   retired) and ActorAccess (the actor's level on the row's project, which decides per row whether
--   its cells are editable on cross-project pages), and ProjectName (the cross-project grid's
--   Project column).
-- Entity app.DailyActivity (source: tblDailyActivityList). Module: daily-activities (#19).
-- ActorGrants / ActorRevokes (ADR-0024): the actor's per-person overrides of 'daily-activities' in the
--   row's project (dbo.ufn_Permission_Overrides), so the datasheet gates cells as the procs do.
-- CustomCellsJson: on one project's list, each row's values in the columns that project added
--   (ufn_DailyActivity_CustomCells); NULL on the cross-project list, which shows no added columns.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivity_List
    @ActorUserId      INT,
    @ProjectId        INT           = NULL,
    @Search           NVARCHAR(100) = NULL,
    @SortBy           NVARCHAR(50)  = NULL,
    @SortDir          VARCHAR(4)    = 'asc',
    @Page             INT           = 1,
    @PageSize         INT           = 25,
    @ActivityStatusId INT           = NULL,
    @TaskType         NVARCHAR(255) = NULL,
    @WithoutProject   BIT           = 0
AS
BEGIN
    SET NOCOUNT ON;

    -- The actor's role is read from auth.User, never trusted from the caller.
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @SortDir  = CASE WHEN LOWER(@SortDir) = 'desc' THEN 'desc' ELSE 'asc' END;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'daily-activities:read';

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT da.DailyActivityId,
           da.[ProjectId],
           p.ProjectName,
           da.[ActivityStatusId],
           st.Label AS ActivityStatus,
           da.[Requester],
           da.[RequesterPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = da.RequesterPersonId) AS RequesterPersonName,
           da.[Task],
           da.[MyActivity],
           da.[ActivityDate],
           da.[Comments],
           da.[RequestDate],
           da.[Status],
           da.[CompleteDate],
           da.[ContactMethod],
           da.[TimeSpent],
           da.[AssignedTo],
           da.[AssignedToPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = da.AssignedToPersonId) AS AssignedToPersonName,
           da.[TaskType],
           da.[Progress],
           da.KeyDeliverableId,
           da.BoardCardId,
           da.FinancialLineId,
           da.IsBillable,
           da.HourlyRateSnapshot,
           da.CreatedAtUtc,
           da.UpdatedAtUtc,
           CAST(da.RowVer AS BIGINT) AS RowVer,
           CASE WHEN @ProjectId IS NOT NULL THEN dbo.ufn_DailyActivity_CustomCells(da.DailyActivityId) END AS CustomCellsJson,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.DailyActivity da
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, da.ProjectId, 1) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, da.ProjectId, N'daily-activities') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, da.ProjectId, N'daily-activities') ov
    LEFT JOIN app.LookupOption st ON st.LookupOptionId = da.ActivityStatusId
    LEFT JOIN app.Project p ON p.ProjectId = da.ProjectId
    OUTER APPLY (SELECT lp.DisplayName AS RequesterLinkedName FROM app.Person AS lp WHERE lp.PersonId = da.RequesterPersonId) AS requesterp
    WHERE da.IsDeleted = 0
      AND (@ProjectId IS NULL OR da.ProjectId = @ProjectId)
      AND (ISNULL(@WithoutProject, 0) = 0 OR da.ProjectId IS NULL)
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
      AND (@ActivityStatusId IS NULL OR da.ActivityStatusId = @ActivityStatusId)
      AND (@TaskType         IS NULL OR da.[TaskType]       = @TaskType)
      AND (@Search IS NULL
           OR da.[Task]       LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR COALESCE(requesterp.RequesterLinkedName, da.[Requester]) LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR da.[MyActivity] LIKE N'%' + @Search + N'%' ESCAPE N'\')
    ORDER BY
        CASE WHEN @SortBy = N'RequestDate'  AND @SortDir = 'asc'  THEN da.[RequestDate]  END ASC,
        CASE WHEN @SortBy = N'RequestDate'  AND @SortDir = 'desc' THEN da.[RequestDate]  END DESC,
        CASE WHEN @SortBy = N'ActivityDate' AND @SortDir = 'asc'  THEN da.[ActivityDate] END ASC,
        CASE WHEN @SortBy = N'ActivityDate' AND @SortDir = 'desc' THEN da.[ActivityDate] END DESC,
        CASE WHEN @SortBy = N'Status'       AND @SortDir = 'asc'  THEN da.[Status]       END ASC,
        CASE WHEN @SortBy = N'Status'       AND @SortDir = 'desc' THEN da.[Status]       END DESC,
        CASE WHEN @SortBy = N'CompleteDate' AND @SortDir = 'asc'  THEN da.[CompleteDate] END ASC,
        CASE WHEN @SortBy = N'CompleteDate' AND @SortDir = 'desc' THEN da.[CompleteDate] END DESC,
        da.DailyActivityId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
