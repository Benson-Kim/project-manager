-- 152_todo_item_schedule_overnight.sql — a to-do's planner slot may run past midnight (23:45 to
--   01:00): CK_TodoItem_Schedule (migration 082) is replaced. The end is still after the start, and
--   now less than a day after it; midnight to midnight stays allowed. Every slot the old rule let
--   in passes the new one.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = N'CK_TodoItem_Schedule' AND parent_object_id = OBJECT_ID(N'app.TodoItem'))
    ALTER TABLE app.TodoItem DROP CONSTRAINT CK_TodoItem_Schedule;
GO

ALTER TABLE app.TodoItem WITH CHECK ADD CONSTRAINT CK_TodoItem_Schedule CHECK (
    (ScheduledStart IS NULL AND ScheduledEnd IS NULL)
    OR (ScheduledStart IS NOT NULL AND ScheduledEnd IS NOT NULL
        AND ScheduledEnd > ScheduledStart
        AND (ScheduledEnd < DATEADD(DAY, 1, ScheduledStart)
             OR ScheduledEnd <= DATEADD(DAY, 1, CAST(CAST(ScheduledStart AS DATE) AS DATETIME2(0))))));
GO
