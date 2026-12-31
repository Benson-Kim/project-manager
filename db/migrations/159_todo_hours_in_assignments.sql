-- To-do hours reach the assignment index: rows written before dbo.ufn_Assignment_Source read
-- app.TodoItem.EffortHours hold no hours, and seed 034 only adds rows that are missing. Each live
-- to-do's rows take the to-do's hours where they differ. Idempotent.
USE ProjectManager;
GO

UPDATE a
SET EffortHours = t.EffortHours
FROM app.Assignment AS a
JOIN app.TodoItem AS t ON t.TodoItemId = a.EntityId AND t.IsDeleted = 0
WHERE a.EntityName = N'app.TodoItem' AND a.IsDeleted = 0
  AND EXISTS (SELECT a.EffortHours EXCEPT SELECT t.EffortHours);
GO
