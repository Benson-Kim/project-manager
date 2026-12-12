-- usp_Lesson_ListForTransfer — every lesson of a project, for a transfer file to be made from
--   (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- The stage travels by its own ExportUid; the risk or issue the lesson was raised as has no key that
--   crosses, so it does not travel. Its id comes back all the same, unexported: an import writes it
--   straight back, so bringing a file in cannot quietly cut the lesson loose from it.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Lesson_ListForTransfer
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'governance:read', @AllowProjectless = 0;

    SELECT l.LessonId,
           CAST(l.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(s.ExportUid AS NVARCHAR(36)) AS StageExportUid,
           l.DateLogged,
           l.LoggedBy,
           l.Audience,
           l.Polarity,
           l.EventText,
           l.EffectText,
           l.CausesTrigger,
           l.EarlyWarnings,
           l.IdentifiedAsRisk,
           l.Recommendations,
           l.ActionOwner,
           l.ActionStatus,
           l.RiskIssueId,
           l.IsDeleted,
           ISNULL(l.UpdatedAtUtc, l.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(l.RowVer AS BIGINT) AS RowVer
    FROM app.Lesson AS l
    LEFT JOIN app.ProjectStage AS s
        ON s.StageId = l.StageId AND s.ProjectId = l.ProjectId
    WHERE l.ProjectId = @ProjectId
    ORDER BY l.LessonId;
END;
GO
