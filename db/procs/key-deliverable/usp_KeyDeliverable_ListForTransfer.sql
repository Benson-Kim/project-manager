-- usp_KeyDeliverable_ListForTransfer — every work item of a project, for a transfer file to be made
--   from (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise an item deleted here by
--   its ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- Row ids are for the importer's own writes in this database and are never put in a file; the file
--   refers to rows by ExportUid. Dates leave as YYYY-MM-DD, so no time zone can move one.
-- Second result set: the live dependencies between live items, as ExportUid pairs.
-- Assignees are not carried, they are people of this project's own stakeholder list. Their ids come
--   back as AssigneeIds for the importer's own full update, which would otherwise clear them.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_ListForTransfer
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'key-deliverables:read', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT k.KeyDeliverableId,
           CAST(k.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(CASE WHEN pvis.CanSee = 1 THEN p.ExportUid END AS NVARCHAR(36)) AS ParentExportUid,
           k.SortOrder,
           k.KeyRequirement,
           CONVERT(CHAR(10), k.RequestedDate, 23) AS RequestedDate,
           CONVERT(CHAR(10), dt.StartDate, 23) AS StartDate,
           CONVERT(CHAR(10), dt.Deadline, 23) AS Deadline,
           CONVERT(CHAR(10), k.ActualDate, 23) AS ActualDate,
           k.Priority,
           k.[Status],
           k.Color,
           k.IsMilestone,
           k.Budget,
           k.Note,
           k.IsDeleted,
           k.CreatedAtUtc,
           ISNULL(k.UpdatedAtUtc, k.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(k.RowVer AS BIGINT) AS RowVer,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM app.KeyDeliverable AS c
                                  WHERE c.ParentKeyDeliverableId = k.KeyDeliverableId
                                    AND c.ProjectId = k.ProjectId AND c.IsDeleted = 0)
                     THEN 1 ELSE 0 END AS BIT) AS HasChildren,
           (SELECT N'[' + STRING_AGG(CAST(a.StakeholderId AS NVARCHAR(MAX)), N',') + N']'
            FROM app.KeyDeliverableAssignee AS a
            WHERE a.KeyDeliverableId = k.KeyDeliverableId) AS AssigneeIds
    FROM app.KeyDeliverable AS k
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) kvis
    CROSS APPLY dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, k.ProjectId, k.KeyDeliverableId,
                                                k.StartDate, k.Deadline, 0) AS dt
    LEFT JOIN app.KeyDeliverable AS p
        ON p.KeyDeliverableId = k.ParentKeyDeliverableId AND p.ProjectId = k.ProjectId
    OUTER APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, p.ProjectId, p.VisibilityScope) pvis
    WHERE k.ProjectId = @ProjectId
      AND kvis.CanSee = 1
    ORDER BY k.KeyDeliverableId;

    SELECT CAST(a.ExportUid AS NVARCHAR(36)) AS PredecessorExportUid,
           CAST(b.ExportUid AS NVARCHAR(36)) AS SuccessorExportUid,
           d.DependencyType,
           d.LagDays
    FROM app.KeyDeliverableDependency AS d
    JOIN app.KeyDeliverable AS a ON a.KeyDeliverableId = d.PredecessorId AND a.ProjectId = d.ProjectId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, a.ProjectId, a.VisibilityScope) avis
    JOIN app.KeyDeliverable AS b ON b.KeyDeliverableId = d.SuccessorId AND b.ProjectId = d.ProjectId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, b.ProjectId, b.VisibilityScope) bvis
    WHERE d.ProjectId = @ProjectId AND d.IsDeleted = 0 AND a.IsDeleted = 0 AND b.IsDeleted = 0
      AND avis.CanSee = 1 AND bvis.CanSee = 1
    ORDER BY d.DependencyId;
END;
GO
