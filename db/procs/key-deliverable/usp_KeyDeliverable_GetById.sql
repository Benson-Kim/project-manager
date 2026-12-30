-- usp_KeyDeliverable_GetById — fetch one active app.KeyDeliverable row with assignees;
-- THROW 50001 when absent/soft-deleted.
-- Row-level access via dbo.usp_Project_AssertAccess: NOT_FOUND (50001) vs FORBIDDEN_ROW (50003);
--   Admin bypass; project-less rows are refused for non-Admins.
-- SubItemCount: how many items below it in the work breakdown (ADR-0027) a delete would also remove.
-- PercentComplete: stated, or on an item with sub-items worked out from those this actor may see;
--   so are its dates (dbo.ufn_KeyDeliverable_DatesFor).
-- Budget and Note: the item's own (ADR-0052); a parent's budget is its sub-items' sum, derived in the app.
-- Entity app.KeyDeliverable (source: tblKeyRequirementsDeliverable). Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_GetById
    @KeyDeliverableId INT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10);
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope FROM app.KeyDeliverable WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'key-deliverables:read', @AllowProjectless = 0;

    SELECT kd.KeyDeliverableId,
           kd.[ProjectId],
           kd.ParentKeyDeliverableId,
           kd.SortOrder,
           kd.[KeyRequirement],
           kd.[RequestedDate],
           dt.StartDate,
           dt.[Deadline],
           kd.[ActualDate],
           kd.[Priority],
           kd.[Status],
           kd.Color,
           kd.[IsMilestone],
           kd.Budget,
           CASE WHEN sub.HasChildren = 0 THEN kd.PercentComplete
                ELSE (SELECT CAST(ROUND(pr.Progress, 2) AS DECIMAL(5, 2))
                      FROM dbo.ufn_KeyDeliverable_ProgressFor(@RowProjectId, @ActorRole, @ActorUserId, 0) AS pr
                      WHERE pr.KeyDeliverableId = kd.KeyDeliverableId) END AS PercentComplete,
           kd.PlannedHours,
           kd.Note,
           kd.VisibilityScope,
           sub.HasChildren,
           (SELECT COUNT(*) FROM dbo.ufn_KeyDeliverable_Branch(kd.KeyDeliverableId) AS b
            WHERE b.Depth > 0) AS SubItemCount,
           kd.CreatedAtUtc,
           kd.UpdatedAtUtc,
           CAST(kd.RowVer AS BIGINT) AS RowVer,
           (
               SELECT STRING_AGG(
                   CAST(LTRIM(RTRIM(CONCAT(ISNULL(s.FirstName,''), N' ', ISNULL(s.LastName,'')))) AS NVARCHAR(MAX)),
                   N', '
               ) WITHIN GROUP (ORDER BY s.FirstName, s.LastName)
               FROM app.KeyDeliverableAssignee AS a
               JOIN app.Stakeholder AS s
                   ON s.StakeholderId = a.StakeholderId AND s.IsDeleted = 0
               WHERE a.KeyDeliverableId = kd.KeyDeliverableId
           ) AS AssigneeNames,
           (
               SELECT CAST(a.StakeholderId AS NVARCHAR(20)) AS id,
                      LTRIM(RTRIM(CONCAT(ISNULL(s.FirstName,''), N' ', ISNULL(s.LastName,'')))) AS name
               FROM app.KeyDeliverableAssignee AS a
               JOIN app.Stakeholder AS s
                   ON s.StakeholderId = a.StakeholderId AND s.IsDeleted = 0
               WHERE a.KeyDeliverableId = kd.KeyDeliverableId
               FOR JSON PATH
           ) AS AssigneesJson
    FROM app.KeyDeliverable AS kd
    CROSS APPLY (
        SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM app.KeyDeliverable AS ch
                                      WHERE ch.ParentKeyDeliverableId = kd.KeyDeliverableId
                                        AND ch.IsDeleted = 0)
                         THEN 1 ELSE 0 END AS BIT) AS HasChildren
    ) AS sub
    CROSS APPLY dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, @RowProjectId, kd.KeyDeliverableId,
                                                kd.StartDate, kd.[Deadline], 0) AS dt
    WHERE kd.KeyDeliverableId = @KeyDeliverableId AND kd.IsDeleted = 0;
END;
GO
