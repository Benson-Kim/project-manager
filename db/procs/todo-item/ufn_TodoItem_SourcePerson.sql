-- ufn_TodoItem_SourcePerson — who the record a to-do is made from is assigned to: a checklist item
-- through its stakeholder, a card through its assignee's account, an activity through its person.
-- One row per live source; PersonId and DisplayName are NULL when it names no live person.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_TodoItem_SourcePerson
(
    @EntityName NVARCHAR(100),
    @EntityId   INT
)
RETURNS TABLE
AS
RETURN
    SELECT p.PersonId, p.DisplayName
    FROM (SELECT s.PersonId
          FROM app.ChecklistItem AS ci
          LEFT JOIN app.Stakeholder AS s
                 ON s.StakeholderId = ci.AssigneeStakeholderId AND s.IsDeleted = 0
          WHERE @EntityName = N'app.ChecklistItem' AND ci.ChecklistItemId = @EntityId AND ci.IsDeleted = 0
          UNION ALL
          SELECT holder.PersonId
          FROM app.BoardCard AS c
          LEFT JOIN app.Person AS holder ON holder.UserId = c.AssigneeUserId AND holder.IsDeleted = 0
          WHERE @EntityName = N'app.BoardCard' AND c.BoardCardId = @EntityId AND c.IsDeleted = 0
          UNION ALL
          SELECT da.AssignedToPersonId
          FROM app.DailyActivity AS da
          WHERE @EntityName = N'app.DailyActivity' AND da.DailyActivityId = @EntityId AND da.IsDeleted = 0) AS src
    LEFT JOIN app.Person AS p ON p.PersonId = src.PersonId AND p.IsDeleted = 0;
GO
