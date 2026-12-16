-- 154_cross_link_offset_from_words.sql — a link's sticky keeps its place beside the words it was
-- made from (ADR-0074 §3.7). The offset is from the end of those words; NULL means nobody has moved
-- the sticky, so it sits just under them. EndAPosX/Y stay as the place used when the words are gone.
-- Additive and idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CrossLink', N'EndAWordsX') IS NULL
    ALTER TABLE app.CrossLink ADD
        EndAWordsX INT NULL,
        EndAWordsY INT NULL,
        EndBWordsX INT NULL,
        EndBWordsY INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE name = N'CK_CrossLink_WordsOffset' AND parent_object_id = OBJECT_ID(N'app.CrossLink'))
    ALTER TABLE app.CrossLink ADD CONSTRAINT CK_CrossLink_WordsOffset CHECK (
        ((EndAWordsX IS NULL AND EndAWordsY IS NULL)
            OR (EndAWordsX IS NOT NULL AND EndAWordsY IS NOT NULL AND EndAQuote IS NOT NULL
                AND EndAWordsX BETWEEN -20000 AND 20000 AND EndAWordsY BETWEEN -20000 AND 20000))
        AND ((EndBWordsX IS NULL AND EndBWordsY IS NULL)
            OR (EndBWordsX IS NOT NULL AND EndBWordsY IS NOT NULL AND EndBQuote IS NOT NULL
                AND EndBWordsX BETWEEN -20000 AND 20000 AND EndBWordsY BETWEEN -20000 AND 20000))
    );
GO
