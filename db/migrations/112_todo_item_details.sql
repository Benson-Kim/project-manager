-- 112_todo_item_details.sql — prototype Details fields for todo items.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.TodoItem', N'TodoType') IS NULL
    ALTER TABLE app.TodoItem ADD TodoType NVARCHAR(50) NULL;
GO

IF COL_LENGTH(N'app.TodoItem', N'EffortHours') IS NULL
    ALTER TABLE app.TodoItem ADD EffortHours DECIMAL(6,2) NULL;
GO

IF COL_LENGTH(N'app.TodoItem', N'PredecessorTodoItemId') IS NULL
    ALTER TABLE app.TodoItem ADD PredecessorTodoItemId INT NULL;
GO

IF COL_LENGTH(N'app.TodoItem', N'AutoShiftOnSlip') IS NULL
    ALTER TABLE app.TodoItem
        ADD AutoShiftOnSlip BIT NOT NULL CONSTRAINT DF_TodoItem_AutoShiftOnSlip DEFAULT 0;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE name = N'FK_TodoItem_Predecessor'
      AND parent_object_id = OBJECT_ID(N'app.TodoItem')
)
    ALTER TABLE app.TodoItem
        ADD CONSTRAINT FK_TodoItem_Predecessor
        FOREIGN KEY (PredecessorTodoItemId)
        REFERENCES app.TodoItem (TodoItemId);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_TodoItem_EffortHours'
      AND parent_object_id = OBJECT_ID(N'app.TodoItem')
)
    ALTER TABLE app.TodoItem
        ADD CONSTRAINT CK_TodoItem_EffortHours
        CHECK (EffortHours IS NULL OR EffortHours >= 0);
GO
