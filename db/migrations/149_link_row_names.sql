-- 149_link_row_names.sql — a link or a page note made on a list row kept the name of the row's
--   tick box ("Select Steel frame") instead of the record's own name. Every row name saved from a
--   list before this migration carries that word once, so it is taken off once. A Gantt bar always
--   saved the plain name and is left alone.
-- Idempotent: once it is recorded as applied, running it again changes nothing.
USE ProjectManager;
GO

DECLARE @Word NVARCHAR(10) = N'Select ';
DECLARE @Cut INT = LEN(@Word + N'.') - 1;
DECLARE @Applied BIT = CASE WHEN EXISTS (
    SELECT 1 FROM app.SchemaMigrations WHERE MigrationId = N'149_link_row_names.sql'
) THEN 1 ELSE 0 END;

UPDATE app.CrossLink
SET EndALabel = STUFF(EndALabel, 1, @Cut, N'')
WHERE @Applied = 0
  AND EndAModule <> N'deliverables-gantt'
  AND EndAAnchorKey LIKE N'row:%'
  AND EndALabel LIKE @Word + N'_%';

UPDATE app.CrossLink
SET EndBLabel = STUFF(EndBLabel, 1, @Cut, N'')
WHERE @Applied = 0
  AND EndBModule <> N'deliverables-gantt'
  AND EndBAnchorKey LIKE N'row:%'
  AND EndBLabel LIKE @Word + N'_%';

UPDATE app.PageNote
SET AnchorLabel = STUFF(AnchorLabel, 1, @Cut, N'')
WHERE @Applied = 0
  AND ModuleKey <> N'deliverables-gantt'
  AND AnchorKey LIKE N'row:%'
  AND AnchorLabel LIKE @Word + N'_%';
GO
