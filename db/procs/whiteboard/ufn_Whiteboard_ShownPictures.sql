-- ufn_Whiteboard_ShownPictures — the pictures a stored drawing shows, each as the id its element names
-- it by. A drawing that cannot be read shows none. Read by dbo.usp_Whiteboard_SyncFiles and by the
-- file sweep's list (dbo.usp_FileAttachment_ListRetainedSystem), so the two cannot disagree.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Whiteboard_ShownPictures
(
    @BoardJson NVARCHAR(MAX)
)
RETURNS TABLE
AS
RETURN
    SELECT DISTINCT FileId = e.fileId COLLATE Latin1_General_BIN2
    FROM OPENJSON(CASE WHEN ISJSON(@BoardJson) = 1 THEN @BoardJson END, N'$.elements')
         WITH ([type] NVARCHAR(40) N'$.type', fileId NVARCHAR(100) N'$.fileId') AS e
    WHERE e.[type] = N'image' AND e.fileId IS NOT NULL;
GO
