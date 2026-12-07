-- 108_note_metadata.sql — what the notes workspace's document panel keeps about a note (ADR-0084).
--   app.Note.OwnerName: who is answerable for the note, in their own words. Free text, not a
--     person row: a note may be owned by someone outside the people the app knows.
--   app.Note.StatusKey: where the note as a whole stands, apart from each page's review chip.
--   app.Note.TargetDate: the date the note is working towards.
--   app.Note.TagsJson: the note's tags, a JSON array of short strings.
-- Additive and idempotent: safe to re-run. Every column is nullable, so notes written before this
-- read as having no metadata and nothing needs backfilling.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.Note', N'OwnerName') IS NULL
    ALTER TABLE app.Note ADD OwnerName NVARCHAR(120) NULL;
GO

IF COL_LENGTH(N'app.Note', N'StatusKey') IS NULL
    ALTER TABLE app.Note ADD StatusKey NVARCHAR(24) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Note_StatusKey')
    ALTER TABLE app.Note ADD CONSTRAINT CK_Note_StatusKey
        CHECK (StatusKey IS NULL OR StatusKey IN (N'draft', N'in-review', N'approved', N'archived'));
GO

IF COL_LENGTH(N'app.Note', N'TargetDate') IS NULL
    ALTER TABLE app.Note ADD TargetDate DATE NULL;
GO

IF COL_LENGTH(N'app.Note', N'TagsJson') IS NULL
    ALTER TABLE app.Note ADD TagsJson NVARCHAR(1000) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Note_TagsJson')
    ALTER TABLE app.Note ADD CONSTRAINT CK_Note_TagsJson
        CHECK (TagsJson IS NULL OR ISJSON(TagsJson) = 1);
GO
