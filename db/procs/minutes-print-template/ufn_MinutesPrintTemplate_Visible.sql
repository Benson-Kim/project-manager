-- ufn_MinutesPrintTemplate_Visible — the minutes print templates one person may use (ADR-0092), as
-- an inline table-valued function so the list and every writer answer with the same rows:
--   * their own personal templates (ProjectId NULL);
--   * the shared templates of live projects they can read, with the meetings section readable
--     (dbo.ufn_AccessLevel_Resolve, dbo.ufn_Permission_CanRead).
-- CanEdit: 1 on a personal template (only its owner sees it) and on a shared one whose project the
-- reader manages. Someone else's personal template is never returned.
-- @ActorRole must come from dbo.usp_User_GetActorRole. Procs only; the application never calls it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_MinutesPrintTemplate_Visible
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT
)
RETURNS TABLE
AS
RETURN
    SELECT t.MinutesPrintTemplateId,
           t.Name,
           t.OwnerUserId,
           t.ProjectId,
           p.ProjectName,
           t.LayoutJson,
           t.IsDefault,
           CAST(CASE WHEN t.ProjectId IS NULL THEN 1
                     WHEN acc.AccessLevel = N'Manager' THEN 1
                     ELSE 0 END AS BIT) AS CanEdit,
           COALESCE(t.UpdatedAtUtc, t.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(t.RowVer AS BIGINT) AS RowVer
    FROM app.MinutesPrintTemplate AS t
    LEFT JOIN app.Project AS p ON p.ProjectId = t.ProjectId
    OUTER APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, t.ProjectId, 0) AS acc
    OUTER APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'meetings') AS cr
    WHERE (t.ProjectId IS NULL AND t.OwnerUserId = @ActorUserId)
       OR (t.ProjectId IS NOT NULL AND p.IsDeleted = 0 AND acc.AccessLevel IS NOT NULL AND cr.CanRead = 1);
GO
