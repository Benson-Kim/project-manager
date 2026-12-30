-- One reminder per to-do and recipient, so an assignee can set their own beside the shared one.
-- A NULL recipient is the shared reminder and there is at most one of those too.
USE ProjectManager;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = N'UQ_TodoAlert_TodoItem_Recipient' AND object_id = OBJECT_ID(N'app.TodoAlert'))
    CREATE UNIQUE INDEX UQ_TodoAlert_TodoItem_Recipient ON app.TodoAlert (TodoItemId, RecipientUserId)
        WHERE IsDeleted = 0;
GO
IF EXISTS (SELECT 1 FROM sys.indexes
           WHERE name = N'UQ_TodoAlert_TodoItem' AND object_id = OBJECT_ID(N'app.TodoAlert'))
    DROP INDEX UQ_TodoAlert_TodoItem ON app.TodoAlert;
GO
