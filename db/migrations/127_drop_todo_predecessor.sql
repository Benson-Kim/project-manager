-- 127_drop_todo_predecessor.sql — a to-do no longer names a predecessor.
--   app.TodoItem.PredecessorTodoItemId and AutoShiftOnSlip (migration 112), with the foreign key
--   and the default that came with them, are dropped: nothing reads them any more.
--   dbo.usp_TodoItem_AssertDetails, which only checked the predecessor, goes with them.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

DROP PROCEDURE IF EXISTS dbo.usp_TodoItem_AssertDetails;
GO

IF EXISTS (SELECT 1 FROM sys.foreign_keys
           WHERE name = N'FK_TodoItem_Predecessor'
             AND parent_object_id = OBJECT_ID(N'app.TodoItem'))
    ALTER TABLE app.TodoItem DROP CONSTRAINT FK_TodoItem_Predecessor;
GO

IF COL_LENGTH(N'app.TodoItem', N'PredecessorTodoItemId') IS NOT NULL
    ALTER TABLE app.TodoItem DROP COLUMN PredecessorTodoItemId;
GO

IF EXISTS (SELECT 1 FROM sys.default_constraints
           WHERE name = N'DF_TodoItem_AutoShiftOnSlip'
             AND parent_object_id = OBJECT_ID(N'app.TodoItem'))
    ALTER TABLE app.TodoItem DROP CONSTRAINT DF_TodoItem_AutoShiftOnSlip;
GO

IF COL_LENGTH(N'app.TodoItem', N'AutoShiftOnSlip') IS NOT NULL
    ALTER TABLE app.TodoItem DROP COLUMN AutoShiftOnSlip;
GO
