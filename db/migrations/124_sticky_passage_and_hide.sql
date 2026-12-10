-- 124_sticky_passage_and_hide.sql — a cross-link end can name a passage, and a sticky can be hidden.
-- A link made from selected words keeps those words with a few either side (ADR-0074 §3.6), so
-- following it lands on that passage, not only the page. Each end of a link, and each page note,
-- can be hidden: folded to a small mark in its place, still there, not deleted. Links and notes
-- are their creator's own, so hiding is the creator's alone.
-- Additive and idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CrossLink', N'EndAQuote') IS NULL
    ALTER TABLE app.CrossLink ADD
        EndAQuote       NVARCHAR(300) NULL,
        EndAQuotePrefix NVARCHAR(40)  NULL,
        EndAQuoteSuffix NVARCHAR(40)  NULL,
        EndBQuote       NVARCHAR(300) NULL,
        EndBQuotePrefix NVARCHAR(40)  NULL,
        EndBQuoteSuffix NVARCHAR(40)  NULL;
GO

IF COL_LENGTH(N'app.CrossLink', N'EndAHidden') IS NULL
    ALTER TABLE app.CrossLink ADD
        EndAHidden BIT NOT NULL CONSTRAINT DF_CrossLink_EndAHidden DEFAULT 0,
        EndBHidden BIT NOT NULL CONSTRAINT DF_CrossLink_EndBHidden DEFAULT 0;
GO

-- Words either side only belong with the words they surround.
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_CrossLink_Quote' AND parent_object_id = OBJECT_ID(N'app.CrossLink'))
    ALTER TABLE app.CrossLink ADD CONSTRAINT CK_CrossLink_Quote CHECK (
        (EndAQuote IS NOT NULL OR (EndAQuotePrefix IS NULL AND EndAQuoteSuffix IS NULL))
        AND (EndBQuote IS NOT NULL OR (EndBQuotePrefix IS NULL AND EndBQuoteSuffix IS NULL))
    );
GO

-- Two passages on one record are two places, so the ends differ when their words do. The old
-- rule is replaced once, recognised by not yet naming the passages.
IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = N'CK_CrossLink_DistinctEnds'
             AND parent_object_id = OBJECT_ID(N'app.CrossLink')
             AND definition NOT LIKE N'%EndAQuote%')
    ALTER TABLE app.CrossLink DROP CONSTRAINT CK_CrossLink_DistinctEnds;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_CrossLink_DistinctEnds' AND parent_object_id = OBJECT_ID(N'app.CrossLink'))
    ALTER TABLE app.CrossLink ADD CONSTRAINT CK_CrossLink_DistinctEnds CHECK (
        NOT (
            EndAModule = EndBModule
            AND ISNULL(EndAProjectId, -1) = ISNULL(EndBProjectId, -1)
            AND ISNULL(EndAEntityId, -1) = ISNULL(EndBEntityId, -1)
            AND ISNULL(EndASubEntityId, -1) = ISNULL(EndBSubEntityId, -1)
            AND ISNULL(EndAAnchorKey, N'') = ISNULL(EndBAnchorKey, N'')
            AND ISNULL(EndAQuote, N'') = ISNULL(EndBQuote, N'')
        )
    );
GO

IF COL_LENGTH(N'app.PageNote', N'IsHidden') IS NULL
    ALTER TABLE app.PageNote ADD IsHidden BIT NOT NULL CONSTRAINT DF_PageNote_IsHidden DEFAULT 0;
GO
