-- 164_whiteboard_file.sql — the pictures on a whiteboard. app.WhiteboardFile links app.Whiteboard to
-- app.FileAttachment, the same shared store every other owner uses (see 022); the drawing holds only
-- each picture's id, never its bytes. A whiteboard holds many pictures; a picture belongs to one
-- whiteboard (UQ on FileAttachmentId). Additive and idempotent.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.WhiteboardFile', N'U') IS NULL
BEGIN
    CREATE TABLE app.WhiteboardFile (
        WhiteboardId     INT NOT NULL
            CONSTRAINT FK_WhiteboardFile_Whiteboard REFERENCES app.Whiteboard (WhiteboardId),
        FileAttachmentId INT NOT NULL
            CONSTRAINT FK_WhiteboardFile_FileAttachment REFERENCES app.FileAttachment (FileAttachmentId),
        CONSTRAINT PK_WhiteboardFile PRIMARY KEY (WhiteboardId, FileAttachmentId),
        CONSTRAINT UQ_WhiteboardFile_FileAttachment UNIQUE (FileAttachmentId)
    );
END;
GO
