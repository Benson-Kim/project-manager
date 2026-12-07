-- 110_page_note_position.sql — where a page note sits on the screen it belongs to.
-- A sticky note stays where it was put, so each note carries its own place: pixels from the top
-- left of the page's own area. Notes written before a note had a place are laid out in a tidy grid
-- at their location, so none of them hides another.
-- Additive and idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.PageNote', N'PosX') IS NULL
    ALTER TABLE app.PageNote ADD PosX INT NOT NULL CONSTRAINT DF_PageNote_PosX DEFAULT 0;
GO

IF COL_LENGTH(N'app.PageNote', N'PosY') IS NULL
    ALTER TABLE app.PageNote ADD PosY INT NOT NULL CONSTRAINT DF_PageNote_PosY DEFAULT 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_PageNote_Position' AND parent_object_id = OBJECT_ID(N'app.PageNote'))
    ALTER TABLE app.PageNote ADD CONSTRAINT CK_PageNote_Position CHECK (
        PosX BETWEEN 0 AND 20000 AND PosY BETWEEN 0 AND 20000
    );
GO

WITH seated AS (
    SELECT PosX, PosY,
           ROW_NUMBER() OVER (
               PARTITION BY ModuleKey, ProjectId, EntityId
               ORDER BY CreatedAtUtc, PageNoteId
           ) - 1 AS Seat
    FROM app.PageNote
    WHERE IsDeleted = 0 AND PosX = 0 AND PosY = 0
)
UPDATE seated
SET PosX = 24 + (Seat % 4) * 208,
    PosY = 24 + (Seat / 4) * 148;
GO
