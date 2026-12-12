-- 114_file_storage_hardening.sql — file attachment integrity constraints, note inline-image
-- tracking, and retention sweep indexing (ADR-0026).
--   1. app.NoteFile.IsInline + IX_NoteFile_NoteId_IsInline: marks images embedded into note page
--      HTML/LayoutJson so usp_Note_ListFiles hides them and page updates/deletes prune unreferenced
--      inline files automatically.
--   2. app.FileAttachment foreign keys to auth.[User] (CreatedBy, DeletedBy, UpdatedBy) and
--      CK_FileAttachment_DeletedState ensuring IsDeleted/DeletedAtUtc/DeletedBy stay consistent.
--   3. IX_FileAttachment_DeletedAtUtc filtered covering index for retention sweep queries.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.NoteFile', N'IsInline') IS NULL
    ALTER TABLE app.NoteFile
        ADD IsInline BIT NOT NULL CONSTRAINT DF_NoteFile_IsInline DEFAULT 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_NoteFile_NoteId_IsInline' AND object_id = OBJECT_ID(N'app.NoteFile'))
    CREATE INDEX IX_NoteFile_NoteId_IsInline
        ON app.NoteFile (NoteId, IsInline) INCLUDE (FileAttachmentId);
GO

-- Normalize any legacy soft-delete metadata before adding CK_FileAttachment_DeletedState.
UPDATE app.FileAttachment
SET DeletedAtUtc = NULL,
    DeletedBy    = NULL
WHERE IsDeleted = 0
  AND (DeletedAtUtc IS NOT NULL OR DeletedBy IS NOT NULL);
GO

UPDATE app.FileAttachment
SET DeletedAtUtc = COALESCE(DeletedAtUtc, UpdatedAtUtc, CreatedAtUtc, SYSUTCDATETIME()),
    DeletedBy    = COALESCE(DeletedBy, UpdatedBy, CreatedBy)
WHERE IsDeleted = 1
  AND (DeletedAtUtc IS NULL OR DeletedBy IS NULL);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FileAttachment_CreatedBy')
    ALTER TABLE app.FileAttachment WITH CHECK
        ADD CONSTRAINT FK_FileAttachment_CreatedBy
            FOREIGN KEY (CreatedBy) REFERENCES auth.[User] (UserId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FileAttachment_DeletedBy')
    ALTER TABLE app.FileAttachment WITH CHECK
        ADD CONSTRAINT FK_FileAttachment_DeletedBy
            FOREIGN KEY (DeletedBy) REFERENCES auth.[User] (UserId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FileAttachment_UpdatedBy')
    ALTER TABLE app.FileAttachment WITH CHECK
        ADD CONSTRAINT FK_FileAttachment_UpdatedBy
            FOREIGN KEY (UpdatedBy) REFERENCES auth.[User] (UserId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_FileAttachment_DeletedState')
    ALTER TABLE app.FileAttachment WITH CHECK
        ADD CONSTRAINT CK_FileAttachment_DeletedState
            CHECK (
                (IsDeleted = 0 AND DeletedAtUtc IS NULL AND DeletedBy IS NULL)
                OR (IsDeleted = 1 AND DeletedAtUtc IS NOT NULL AND DeletedBy IS NOT NULL)
            );
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FileAttachment_DeletedAtUtc' AND object_id = OBJECT_ID(N'app.FileAttachment'))
    CREATE INDEX IX_FileAttachment_DeletedAtUtc
        ON app.FileAttachment (DeletedAtUtc) INCLUDE (Sha256, IsDeleted)
        WHERE DeletedAtUtc IS NOT NULL;
GO
