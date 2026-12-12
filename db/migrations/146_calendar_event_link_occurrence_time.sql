-- 146_calendar_event_link_occurrence_time.sql
-- A to-do can repeat more than once a day, so an event link names the occurrence by its start
-- time on the person's wall clock, not only its day: app.CalendarEventLink.OccursOn (DATE) becomes
-- OccursAt (DATETIME2(0)). A link kept from before starts at midnight; the next sync finds no
-- occurrence there and replaces that event with one at the right time. Idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CalendarEventLink', N'OccursOn') IS NOT NULL
   AND COL_LENGTH(N'app.CalendarEventLink', N'OccursAt') IS NULL
BEGIN
    IF EXISTS (SELECT 1 FROM sys.key_constraints
               WHERE name = N'UQ_CalendarEventLink_Occurrence'
                 AND parent_object_id = OBJECT_ID(N'app.CalendarEventLink'))
        ALTER TABLE app.CalendarEventLink DROP CONSTRAINT UQ_CalendarEventLink_Occurrence;

    EXEC sp_rename N'app.CalendarEventLink.OccursOn', N'OccursAt', N'COLUMN';
END
GO

IF EXISTS (SELECT 1
           FROM sys.columns AS c
           JOIN sys.types AS t ON t.user_type_id = c.user_type_id
           WHERE c.object_id = OBJECT_ID(N'app.CalendarEventLink')
             AND c.name = N'OccursAt'
             AND t.name = N'date')
    EXEC (N'ALTER TABLE app.CalendarEventLink ALTER COLUMN OccursAt DATETIME2(0) NULL;');
GO

IF OBJECT_ID(N'app.CalendarEventLink', N'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.key_constraints
                   WHERE name = N'UQ_CalendarEventLink_Occurrence'
                     AND parent_object_id = OBJECT_ID(N'app.CalendarEventLink'))
    EXEC (N'ALTER TABLE app.CalendarEventLink
              ADD CONSTRAINT UQ_CalendarEventLink_Occurrence UNIQUE (CalendarConnectionId, TodoItemId, OccursAt);');
GO
