-- Seed: the search index catches up with every live record of the fifteen indexed kinds (ADR-0091).
-- Seeds run after the migrations and the procs, so this covers the rows written before migration 135
-- and the records the other seeds insert on a new database. It reads
-- dbo.ufn_SearchDocument_Source, the same answer the writers keep, and changes only the rows that
-- differ from it. Idempotent.
USE ProjectManager;
GO
SET XACT_ABORT ON;
BEGIN TRAN;
EXEC internal.usp_SearchDocument_SyncProject @ProjectId = NULL, @AllProjects = 1;
COMMIT;
GO
