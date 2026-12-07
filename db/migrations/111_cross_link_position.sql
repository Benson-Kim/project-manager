-- 111_cross_link_position.sql — where each end of a cross-link sits on the screen it belongs to.
-- A cross-link is a sticky note like any other, so each of its two ends carries its own place:
-- pixels from the top left of that page's own area. Links made before an end had a place are laid
-- out in a tidy grid on each side, so none of them hides another.
-- Additive and idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CrossLink', N'EndAPosX') IS NULL
    ALTER TABLE app.CrossLink ADD EndAPosX INT NOT NULL CONSTRAINT DF_CrossLink_EndAPosX DEFAULT 0;
GO

IF COL_LENGTH(N'app.CrossLink', N'EndAPosY') IS NULL
    ALTER TABLE app.CrossLink ADD EndAPosY INT NOT NULL CONSTRAINT DF_CrossLink_EndAPosY DEFAULT 0;
GO

IF COL_LENGTH(N'app.CrossLink', N'EndBPosX') IS NULL
    ALTER TABLE app.CrossLink ADD EndBPosX INT NOT NULL CONSTRAINT DF_CrossLink_EndBPosX DEFAULT 0;
GO

IF COL_LENGTH(N'app.CrossLink', N'EndBPosY') IS NULL
    ALTER TABLE app.CrossLink ADD EndBPosY INT NOT NULL CONSTRAINT DF_CrossLink_EndBPosY DEFAULT 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_CrossLink_Position' AND parent_object_id = OBJECT_ID(N'app.CrossLink'))
    ALTER TABLE app.CrossLink ADD CONSTRAINT CK_CrossLink_Position CHECK (
        EndAPosX BETWEEN 0 AND 20000 AND EndAPosY BETWEEN 0 AND 20000
        AND EndBPosX BETWEEN 0 AND 20000 AND EndBPosY BETWEEN 0 AND 20000
    );
GO

WITH seatedA AS (
    SELECT EndAPosX, EndAPosY,
           ROW_NUMBER() OVER (
               PARTITION BY EndAModule, EndAProjectId, EndAEntityId
               ORDER BY CreatedAtUtc, CrossLinkId
           ) - 1 AS Seat
    FROM app.CrossLink
    WHERE IsDeleted = 0 AND EndAPosX = 0 AND EndAPosY = 0
)
UPDATE seatedA
SET EndAPosX = 24 + (Seat % 4) * 208,
    EndAPosY = 24 + (Seat / 4) * 148;
GO

WITH seatedB AS (
    SELECT EndBPosX, EndBPosY,
           ROW_NUMBER() OVER (
               PARTITION BY EndBModule, EndBProjectId, EndBEntityId
               ORDER BY CreatedAtUtc, CrossLinkId
           ) - 1 AS Seat
    FROM app.CrossLink
    WHERE IsDeleted = 0 AND EndBPosX = 0 AND EndBPosY = 0
)
UPDATE seatedB
SET EndBPosX = 24 + (Seat % 4) * 208,
    EndBPosY = 24 + (Seat / 4) * 148;
GO
