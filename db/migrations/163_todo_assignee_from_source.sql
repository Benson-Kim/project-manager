-- To-dos made from a checklist item, card or activity belong to the person that record is assigned
-- to. Rows saved before that have neither an assignee nor a name: each takes the one person who
-- follows from its live source, and its row in the assignment index, which only a save would add.
-- Leaves UpdatedAtUtc and UpdatedBy alone. Idempotent.
USE ProjectManager;
GO
DECLARE @Linked TABLE (TodoItemId INT NOT NULL PRIMARY KEY, PersonId INT NOT NULL);

WITH source AS (
    SELECT link.TodoItemId, s.PersonId
    FROM (SELECT TodoItemId, ChecklistItemId FROM app.ChecklistItem WHERE TodoItemId IS NOT NULL
          UNION
          SELECT TodoItemId, ChecklistItemId FROM app.ChecklistCell WHERE TodoItemId IS NOT NULL) AS link
    JOIN app.ChecklistItem AS ci ON ci.ChecklistItemId = link.ChecklistItemId AND ci.IsDeleted = 0
    JOIN app.Checklist AS cl ON cl.ChecklistId = ci.ChecklistId AND cl.IsDeleted = 0
    JOIN app.Stakeholder AS s ON s.StakeholderId = ci.AssigneeStakeholderId AND s.IsDeleted = 0
    UNION ALL
    SELECT t.TodoItemId, holder.PersonId
    FROM app.TodoItem AS t
    JOIN app.BoardCard AS c ON c.BoardCardId = t.BoardCardId AND c.IsDeleted = 0
    JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.IsDeleted = 0
    JOIN app.Person AS holder ON holder.UserId = c.AssigneeUserId AND holder.IsDeleted = 0
    UNION ALL
    SELECT t.TodoItemId, da.AssignedToPersonId
    FROM app.TodoItem AS t
    JOIN app.DailyActivity AS da ON da.DailyActivityId = t.DailyActivityId AND da.IsDeleted = 0
)
INSERT INTO @Linked (TodoItemId, PersonId)
SELECT t.TodoItemId, MIN(p.PersonId)
FROM app.TodoItem AS t
JOIN source AS x ON x.TodoItemId = t.TodoItemId
JOIN app.Person AS p ON p.PersonId = x.PersonId AND p.IsDeleted = 0
WHERE t.IsDeleted = 0 AND t.AssigneePersonId IS NULL AND NULLIF(LTRIM(RTRIM(t.[Assignee])), N'') IS NULL
GROUP BY t.TodoItemId
HAVING COUNT(DISTINCT p.PersonId) = 1;

SET XACT_ABORT ON;
BEGIN TRAN;

UPDATE t
SET AssigneePersonId = p.PersonId, [Assignee] = p.DisplayName
FROM app.TodoItem AS t
JOIN @Linked AS l ON l.TodoItemId = t.TodoItemId
JOIN app.Person AS p ON p.PersonId = l.PersonId;

INSERT INTO app.Assignment
    (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status], EffortHours, CreatedBy)
SELECT l.PersonId, t.ProjectId, N'app.TodoItem', t.TodoItemId,
       COALESCE(NULLIF(LTRIM(RTRIM(LEFT(t.TodoItem, 300))), N''), CONCAT(N'TodoItem #', t.TodoItemId)),
       CAST(t.DueDate AS DATE),
       CASE WHEN t.[Status] IN (N'Completed', N'Cancelled') THEN N'Done' ELSE N'Open' END,
       CASE WHEN t.EffortHours >= 0 THEN t.EffortHours END,
       t.CreatedBy
FROM app.TodoItem AS t
JOIN @Linked AS l ON l.TodoItemId = t.TodoItemId
LEFT JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId
WHERE (t.ProjectId IS NULL OR pr.IsDeleted = 0)
  AND NOT EXISTS (SELECT 1 FROM app.Assignment AS a
                  WHERE a.EntityName = N'app.TodoItem' AND a.EntityId = t.TodoItemId
                    AND a.PersonId = l.PersonId AND a.IsDeleted = 0);

COMMIT;
GO
