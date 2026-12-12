-- 125_todo_type_list_and_calendar_adds.sql — a to-do's Type becomes a managed list, and the app
-- remembers which to-dos a person added to their calendar.
--   * 'todo-item.type' (ADR-0022): the four types migration 112 fixed in a check become options an
--     Admin can rename, recolour, reorder or add to from the drawer's "Edit list…". No label is read
--     by name, so none is locked.
--   * app.TodoCalendarAdd: one row per person and to-do they downloaded as a calendar file
--     (ADR-0086 step 1). The drawer offers "Add to calendar" again only when the to-do changed
--     since, or when no live subscription link already carries it.
-- Additive and idempotent.
USE ProjectManager;
GO

MERGE app.LookupList AS t
USING (SELECT N'todo-item.type' AS ListKey) AS s
ON t.ListKey = s.ListKey
WHEN NOT MATCHED THEN INSERT (ListKey) VALUES (s.ListKey);
GO

DECLARE @Seed TABLE (ListKey NVARCHAR(64), Label NVARCHAR(50), SortOrder INT, IsLocked BIT);
INSERT INTO @Seed (ListKey, Label, SortOrder, IsLocked) VALUES
    (N'todo-item.type', N'Deliverable', 1, 0),
    (N'todo-item.type', N'Milestone',   2, 0),
    (N'todo-item.type', N'Approval',    3, 0),
    (N'todo-item.type', N'Follow-up',   4, 0);

-- Matching on the label (live or retired) never resurrects an option an Admin removed.
MERGE app.LookupOption AS t
USING @Seed AS s
ON t.ListKey = s.ListKey AND t.Label = s.Label
WHEN NOT MATCHED THEN INSERT (ListKey, Label, SortOrder, IsLocked, Color, CreatedBy)
                      VALUES (s.ListKey, s.Label, s.SortOrder, s.IsLocked,
                              CASE s.Label
                                  WHEN N'Deliverable' THEN 'blue'
                                  WHEN N'Milestone'   THEN 'purple'
                                  WHEN N'Approval'    THEN 'orange'
                                  WHEN N'Follow-up'   THEN 'gray'
                              END, 0);
GO

IF OBJECT_ID(N'app.TodoCalendarAdd', N'U') IS NULL
BEGIN
    CREATE TABLE app.TodoCalendarAdd (
        TodoItemId INT NOT NULL
            CONSTRAINT FK_TodoCalendarAdd_TodoItem REFERENCES app.TodoItem(TodoItemId),
        UserId INT NOT NULL
            CONSTRAINT FK_TodoCalendarAdd_User REFERENCES auth.[User](UserId),
        AddedAtUtc DATETIME2 NOT NULL
            CONSTRAINT DF_TodoCalendarAdd_AddedAtUtc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_TodoCalendarAdd PRIMARY KEY (TodoItemId, UserId)
    );
END;
GO
