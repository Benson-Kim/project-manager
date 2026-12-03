-- 104_canvas_swim_lanes.sql — the swim lanes of a requirements canvas.
-- LanesJson holds the lane state of one canvas as one document: the lanes in order with their names,
--   which lane each card is in, and the counter that numbers new lanes. NULL means the canvas is not
--   in swim lane mode and its cards sit where they were placed. The canvas row's own RowVer is the
--   version, so two people changing the lanes at once meet a 409 and never overwrite each other.
-- Additive and nullable, so an older build ignores the column.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.RequirementCanvas', N'LanesJson') IS NULL
    ALTER TABLE app.RequirementCanvas ADD LanesJson NVARCHAR(MAX) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_RequirementCanvas_LanesJson')
    ALTER TABLE app.RequirementCanvas
        ADD CONSTRAINT CK_RequirementCanvas_LanesJson
        CHECK (LanesJson IS NULL OR ISJSON(LanesJson) = 1);
GO
