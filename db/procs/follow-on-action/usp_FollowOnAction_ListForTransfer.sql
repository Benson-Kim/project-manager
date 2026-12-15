-- usp_FollowOnAction_ListForTransfer — every follow-on action of a project, for a transfer file to
--   be made from (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- The stage travels by its own ExportUid; the risk or issue raised against the action has no key
--   that crosses, so it does not travel. Its id comes back all the same, unexported: an import
--   writes it straight back, so bringing a file in cannot quietly cut the action loose from it.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FollowOnAction_ListForTransfer
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'governance:read', @AllowProjectless = 0;

    SELECT f.FollowOnActionId,
           CAST(f.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(s.ExportUid AS NVARCHAR(36)) AS StageExportUid,
           f.Title,
           f.[Description],
           f.AssignedOwner,
           f.TargetDate,
           f.[Status],
           f.HandoverNotes,
           f.RiskIssueId,
           f.IsDeleted,
           ISNULL(f.UpdatedAtUtc, f.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.FollowOnAction AS f
    LEFT JOIN app.ProjectStage AS s
        ON s.StageId = f.StageId AND s.ProjectId = f.ProjectId
    WHERE f.ProjectId = @ProjectId
    ORDER BY f.FollowOnActionId;
END;
GO
