-- usp_Whiteboard_SyncFiles — make a whiteboard's stored pictures match its drawing (migration 164). Runs
--   inside the transaction of the save, delete and restore procs, after their access check; it opens
--   none of its own.
-- A picture the drawing no longer shows is soft-deleted, which frees its quota; the file sweep removes
--   its bytes after the grace period. One the drawing shows again (Undo, another screen that saved
--   first, a restored whiteboard) comes back, if the quota of the project has room for it, or that of
--   whoever added it where there is no project. A deleted whiteboard, or one of a deleted project,
--   shows nothing.
-- An element names its picture as wb-<WhiteboardId>-<FileAttachmentId>.
-- THROW 50004 VALIDATION (no quota given for a picture that comes back) | 50006 QUOTA_EXCEEDED.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_SyncFiles
    @WhiteboardId INT,
    @QuotaBytes   BIGINT = NULL,
    @ActorUserId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF NOT EXISTS (SELECT 1 FROM app.WhiteboardFile WHERE WhiteboardId = @WhiteboardId)
        RETURN;

    DECLARE @ProjectId INT, @BoardJson NVARCHAR(MAX);
    SELECT @ProjectId = w.ProjectId,
           @BoardJson = CASE WHEN w.IsDeleted = 0
                                  AND (w.ProjectId IS NULL
                                       OR EXISTS (SELECT 1 FROM app.Project AS p
                                                  WHERE p.ProjectId = w.ProjectId AND p.IsDeleted = 0))
                             THEN w.BoardJson END
    FROM app.Whiteboard AS w
    WHERE w.WhiteboardId = @WhiteboardId;

    DECLARE @Shown TABLE (FileId NVARCHAR(100) COLLATE Latin1_General_BIN2 PRIMARY KEY);
    INSERT INTO @Shown (FileId)
    SELECT FileId FROM dbo.ufn_Whiteboard_ShownPictures(@BoardJson);

    DECLARE @Changed TABLE (
        FileAttachmentId INT PRIMARY KEY,
        CreatedBy        INT NOT NULL,
        SizeBytes        BIGINT NOT NULL,
        Removes          BIT NOT NULL
    );
    INSERT INTO @Changed (FileAttachmentId, CreatedBy, SizeBytes, Removes)
    SELECT f.FileAttachmentId, f.CreatedBy, ISNULL(f.SizeBytes, 0), CASE WHEN s.FileId IS NULL THEN 1 ELSE 0 END
    FROM app.WhiteboardFile AS l
    JOIN app.FileAttachment AS f ON f.FileAttachmentId = l.FileAttachmentId
    LEFT JOIN @Shown AS s
           ON s.FileId = CONCAT(N'wb-', @WhiteboardId, N'-', f.FileAttachmentId) COLLATE Latin1_General_BIN2
    WHERE l.WhiteboardId = @WhiteboardId
      AND ((s.FileId IS NULL AND f.IsDeleted = 0) OR (s.FileId IS NOT NULL AND f.IsDeleted = 1));
    IF @@ROWCOUNT = 0
        RETURN;

    UPDATE f SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    FROM app.FileAttachment AS f
    JOIN @Changed AS c ON c.FileAttachmentId = f.FileAttachmentId
    WHERE c.Removes = 1 AND f.IsDeleted = 0;

    IF EXISTS (SELECT 1 FROM @Changed WHERE Removes = 0)
    BEGIN
        IF @QuotaBytes IS NULL OR @QuotaBytes <= 0
            THROW 50004, N'VALIDATION:A positive attachment quota is required', 1;

        DECLARE @Bucket NVARCHAR(64), @Lock INT, @Used BIGINT, @Returning BIGINT;
        DECLARE @CreatorId INT = (SELECT MIN(CreatedBy) FROM @Changed WHERE Removes = 0);
        WHILE @CreatorId IS NOT NULL
        BEGIN
            SET @Bucket = CASE WHEN @ProjectId IS NOT NULL
                               THEN N'file-quota:' + CAST(@ProjectId AS NVARCHAR(12))
                               ELSE N'file-quota:user:' + CAST(@CreatorId AS NVARCHAR(12))
                          END;
            EXEC @Lock = sp_getapplock @Resource = @Bucket, @LockMode = 'Exclusive',
                                       @LockOwner = 'Transaction', @LockTimeout = 15000;
            IF @Lock < 0
                THROW 50999, N'INTERNAL:The attachment quota is busy', 1;

            SET @Returning = (SELECT SUM(SizeBytes) FROM @Changed
                              WHERE Removes = 0 AND (@ProjectId IS NOT NULL OR CreatedBy = @CreatorId));
            SET @Used = ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                                WHERE IsDeleted = 0
                                  AND ((@ProjectId IS NOT NULL AND ProjectId = @ProjectId)
                                       OR (@ProjectId IS NULL AND ProjectId IS NULL AND CreatedBy = @CreatorId))), 0);
            IF @Used + @Returning > @QuotaBytes
                THROW 50006, N'QUOTA_EXCEEDED:The project has no room for this file', 1;

            SET @CreatorId = CASE WHEN @ProjectId IS NULL
                                  THEN (SELECT MIN(CreatedBy) FROM @Changed
                                        WHERE Removes = 0 AND CreatedBy > @CreatorId)
                             END;
        END;

        UPDATE f SET
            IsDeleted    = 0,
            DeletedAtUtc = NULL,
            DeletedBy    = NULL,
            UpdatedAtUtc = SYSUTCDATETIME(),
            UpdatedBy    = @ActorUserId
        FROM app.FileAttachment AS f
        JOIN @Changed AS c ON c.FileAttachmentId = f.FileAttachmentId
        WHERE c.Removes = 0 AND f.IsDeleted = 1;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, CASE WHEN c.Removes = 1 THEN N'Delete' ELSE N'Restore' END,
           N'app.FileAttachment', CAST(c.FileAttachmentId AS NVARCHAR(64)), @ProjectId, f.FileName,
           CASE WHEN c.Removes = 1 THEN j.Picture END,
           CASE WHEN c.Removes = 0 THEN j.Picture END
    FROM @Changed AS c
    JOIN app.FileAttachment AS f ON f.FileAttachmentId = c.FileAttachmentId
    CROSS APPLY (SELECT (SELECT f.FileAttachmentId, @WhiteboardId AS WhiteboardId, f.ProjectId, f.FileName,
                                f.ContentType, f.SizeBytes, f.Sha256
                         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS Picture) AS j;
END;
GO
