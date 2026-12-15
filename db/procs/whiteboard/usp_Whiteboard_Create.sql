-- usp_Whiteboard_Create — a new, empty whiteboard (migration 086).
-- @ProjectId NULL makes a whiteboard in the shared space, belonging to no project (migration 109).
-- Access: Contributor + whiteboard:create. Answers with the same columns as usp_Whiteboard_List.
-- Two creates in one space cannot pass the name check together: the name lock is taken on the space,
--   so it holds for the shared space, which has no project row to lock.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_Create
    @ProjectId   INT = NULL,
    @Name        NVARCHAR(200),
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'whiteboard:create', @AllowProjectless = 1;

    SET @Name = TRIM(@Name);

    BEGIN TRAN;

    EXEC dbo.usp_Whiteboard_LockSpace @ProjectId = @ProjectId;

    EXEC dbo.usp_Whiteboard_AssertName @ProjectId = @ProjectId, @Name = @Name;

    INSERT INTO app.Whiteboard (ProjectId, Name, BoardJson, CreatedBy)
    VALUES (@ProjectId, @Name, N'{"version":1,"elements":[],"appState":{"viewBackgroundColor":"#ffffff"}}', @ActorUserId);
    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.Whiteboard', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(@Name, 255), N''),
            (SELECT @Id AS whiteboardId, @ProjectId AS projectId, @Name AS name
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    SELECT WhiteboardId, Name, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Whiteboard
    WHERE WhiteboardId = @Id;
END;
GO
