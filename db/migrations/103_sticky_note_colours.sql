-- 103_sticky_note_colours.sql — the sticky-note palette: ten colours on cross-links and page notes.
-- teal, yellow, orange, purple, sky, red, pink, green, forest and gray. The old `blue` is the new
-- `sky` (light blue), so existing blue rows are renamed rather than refused. The colour stays on the
-- row, so a note looks the same to everyone and after a reload.
-- Idempotent: the constraint is only rebuilt while it still lacks the new colours.
USE ProjectManager;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = N'CK_CrossLink_Color' AND parent_object_id = OBJECT_ID(N'app.CrossLink')
             AND definition NOT LIKE N'%teal%')
    ALTER TABLE app.CrossLink DROP CONSTRAINT CK_CrossLink_Color;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = N'CK_PageNote_Color' AND parent_object_id = OBJECT_ID(N'app.PageNote')
             AND definition NOT LIKE N'%teal%')
    ALTER TABLE app.PageNote DROP CONSTRAINT CK_PageNote_Color;
GO

UPDATE app.CrossLink SET Color = N'sky' WHERE Color = N'blue';
UPDATE app.PageNote SET Color = N'sky' WHERE Color = N'blue';
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_CrossLink_Color' AND parent_object_id = OBJECT_ID(N'app.CrossLink'))
    ALTER TABLE app.CrossLink ADD CONSTRAINT CK_CrossLink_Color CHECK (
        Color IN (N'teal', N'yellow', N'orange', N'purple', N'sky', N'red', N'pink', N'green', N'forest', N'gray')
    );
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_PageNote_Color' AND parent_object_id = OBJECT_ID(N'app.PageNote'))
    ALTER TABLE app.PageNote ADD CONSTRAINT CK_PageNote_Color CHECK (
        Color IN (N'teal', N'yellow', N'orange', N'purple', N'sky', N'red', N'pink', N'green', N'forest', N'gray')
    );
GO
