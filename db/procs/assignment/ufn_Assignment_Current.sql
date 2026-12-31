-- ufn_Assignment_Current — the live app.Assignment rows as they are to be counted, for every read
-- that lists or totals a person's work:
--   * a card's to-do is Done while its card sits in a "done" column, and open again once moved back;
--   * a card, checklist item or activity assigned to the person who also holds a to-do made from it
--     carries that to-do's AssignmentId in ReplacedById. The caller drops the record only when the
--     reader is shown that to-do, so the work counts once and never disappears; a to-do finished
--     before its record stands for nothing. Of several to-dos, the unfinished one due first stands
--     (then the oldest) and the others count as work of their own.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Assignment_Current()
RETURNS TABLE
AS
RETURN
    SELECT a.AssignmentId,
           a.PersonId,
           a.ProjectId,
           a.EntityName,
           a.EntityId,
           a.WorkTitle,
           a.DueDate,
           CASE WHEN done.BoardCardId IS NOT NULL THEN N'Done' ELSE a.[Status] END AS [Status],
           a.EffortHours,
           stands.AssignmentId AS ReplacedById
    FROM app.Assignment AS a
    LEFT JOIN app.TodoItem AS t
           ON a.EntityName = N'app.TodoItem' AND t.TodoItemId = a.EntityId AND t.IsDeleted = 0
    OUTER APPLY dbo.ufn_BoardCard_IsDone(t.BoardCardId) AS done
    OUTER APPLY (
        SELECT TOP (1) ta.AssignmentId
        FROM (SELECT TodoItemId FROM app.TodoItem
              WHERE a.EntityName = N'app.BoardCard' AND BoardCardId = a.EntityId
                AND BoardCardId IS NOT NULL AND IsDeleted = 0
              UNION ALL
              SELECT TodoItemId FROM app.ChecklistItem
              WHERE a.EntityName = N'app.ChecklistItem' AND ChecklistItemId = a.EntityId
              UNION ALL
              SELECT TodoItemId FROM app.ChecklistCell
              WHERE a.EntityName = N'app.ChecklistItem' AND ChecklistItemId = a.EntityId
              UNION ALL
              SELECT TodoItemId FROM app.TodoItem
              WHERE a.EntityName = N'app.DailyActivity' AND DailyActivityId = a.EntityId AND IsDeleted = 0) AS made
        JOIN app.TodoItem AS mt ON mt.TodoItemId = made.TodoItemId AND mt.IsDeleted = 0
        -- Looked up from the record's to-dos. Left to choose, the plan reads all the person's
        -- to-do rows once for every record they hold.
        JOIN app.Assignment AS ta WITH (FORCESEEK (UX_Assignment_Entity_Person (EntityName, EntityId, PersonId)))
             ON ta.EntityName = N'app.TodoItem' AND ta.EntityId = mt.TodoItemId
            AND ta.PersonId = a.PersonId AND ta.IsDeleted = 0
            AND (ta.[Status] <> N'Done' OR a.[Status] = N'Done')
        ORDER BY IIF(ta.[Status] = N'Done', 1, 0), IIF(ta.DueDate IS NULL, 1, 0), ta.DueDate, ta.AssignmentId
    ) AS stands
    WHERE a.IsDeleted = 0;
GO
