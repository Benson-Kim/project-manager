-- usp_FileAttachment_ListRetainedSystem — scheduler-only retained Sha256 list
-- for the internal machine-to-machine orphan file sweep endpoint. No user
-- session exists in that workflow; interactive callers use usp_FileAttachment_ListRetained.
-- A deleted whiteboard of a live project can be restored however old it is, so the pictures its
-- drawing shows are kept too, and all of its pictures where the drawing cannot be read.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FileAttachment_ListRetainedSystem
    @GraceDays INT = 30
AS
BEGIN
    SET NOCOUNT ON;

    IF @GraceDays IS NULL OR @GraceDays < 1 OR @GraceDays > 3650
        THROW 50004, N'VALIDATION:GraceDays must be between 1 and 3650', 1;

    DECLARE @Cutoff DATETIME2 = DATEADD(DAY, -@GraceDays, SYSUTCDATETIME());

    -- Only boards holding a picture the grace period no longer covers are read, each drawing once.
    DECLARE @Binned TABLE (WhiteboardId INT PRIMARY KEY, Readable BIT NOT NULL);
    INSERT INTO @Binned (WhiteboardId, Readable)
    SELECT w.WhiteboardId,
           CASE WHEN ISJSON(w.BoardJson) = 1
                THEN CASE WHEN JSON_QUERY(w.BoardJson, N'$.elements') IS NOT NULL THEN 1 ELSE 0 END
                ELSE 0 END
    FROM app.Whiteboard AS w
    JOIN app.Project AS p ON p.ProjectId = w.ProjectId AND p.IsDeleted = 0
    WHERE w.IsDeleted = 1
      AND EXISTS (SELECT 1
                  FROM app.WhiteboardFile AS l
                  JOIN app.FileAttachment AS f ON f.FileAttachmentId = l.FileAttachmentId
                  WHERE l.WhiteboardId = w.WhiteboardId AND f.IsDeleted = 1 AND f.DeletedAtUtc < @Cutoff);

    DECLARE @Shown TABLE (
        WhiteboardId INT NOT NULL,
        FileId       NVARCHAR(100) COLLATE Latin1_General_BIN2 NOT NULL,
        PRIMARY KEY (WhiteboardId, FileId)
    );
    INSERT INTO @Shown (WhiteboardId, FileId)
    SELECT w.WhiteboardId, s.FileId
    FROM @Binned AS b
    JOIN app.Whiteboard AS w ON w.WhiteboardId = b.WhiteboardId
    CROSS APPLY dbo.ufn_Whiteboard_ShownPictures(w.BoardJson) AS s
    WHERE b.Readable = 1;

    SELECT fa.Sha256
    FROM app.FileAttachment AS fa
    WHERE fa.Sha256 IS NOT NULL
      AND (
          fa.IsDeleted = 0
          OR fa.DeletedAtUtc IS NULL
          OR fa.DeletedAtUtc >= @Cutoff
      )
    UNION
    SELECT fa.Sha256
    FROM @Binned AS b
    JOIN app.WhiteboardFile AS l ON l.WhiteboardId = b.WhiteboardId
    JOIN app.FileAttachment AS fa ON fa.FileAttachmentId = l.FileAttachmentId
    WHERE fa.Sha256 IS NOT NULL
      AND (b.Readable = 0
           OR EXISTS (SELECT 1 FROM @Shown AS s
                      WHERE s.WhiteboardId = b.WhiteboardId
                        AND s.FileId = CONCAT(N'wb-', b.WhiteboardId, N'-', fa.FileAttachmentId)
                                       COLLATE Latin1_General_BIN2));
END;
GO
