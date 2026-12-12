-- ufn_Person_Membership — the live projects a person belongs to, and the people a project holds
-- (ADR-0083): a project member row (linked directly, or through the account it names) or a
-- stakeholder row. Either filter may be NULL. A person appears once per row that places them, so
-- callers ask EXISTS rather than count.
-- This answers "who is on this project", never "who may open it": access stays
-- dbo.ufn_AccessLevel_Resolve over app.ProjectAssignee.UserId (ADR-0021).
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Person_Membership
(
    @PersonId  INT,
    @ProjectId INT
)
RETURNS TABLE
AS
RETURN
    SELECT pa.PersonId, pa.ProjectId
    FROM app.ProjectAssignee AS pa
    JOIN app.Project AS p ON p.ProjectId = pa.ProjectId AND p.IsDeleted = 0
    WHERE pa.IsDeleted = 0 AND pa.PersonId IS NOT NULL
      AND (@PersonId IS NULL OR pa.PersonId = @PersonId)
      AND (@ProjectId IS NULL OR pa.ProjectId = @ProjectId)
    UNION ALL
    SELECT pe.PersonId, pa.ProjectId
    FROM app.ProjectAssignee AS pa
    JOIN app.Person AS pe ON pe.UserId = pa.UserId AND pe.IsDeleted = 0
    JOIN app.Project AS p ON p.ProjectId = pa.ProjectId AND p.IsDeleted = 0
    WHERE pa.IsDeleted = 0 AND pa.PersonId IS NULL AND pa.UserId IS NOT NULL
      AND (@PersonId IS NULL OR pe.PersonId = @PersonId)
      AND (@ProjectId IS NULL OR pa.ProjectId = @ProjectId)
    UNION ALL
    SELECT s.PersonId, s.ProjectId
    FROM app.Stakeholder AS s
    JOIN app.Project AS p ON p.ProjectId = s.ProjectId AND p.IsDeleted = 0
    WHERE s.IsDeleted = 0 AND s.PersonId IS NOT NULL
      AND (@PersonId IS NULL OR s.PersonId = @PersonId)
      AND (@ProjectId IS NULL OR s.ProjectId = @ProjectId);
GO
