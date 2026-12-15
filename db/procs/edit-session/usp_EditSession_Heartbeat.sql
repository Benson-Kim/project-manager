-- usp_EditSession_Heartbeat — say "this tab has this record open", and hear who else does
-- (ADR-0092). An open editor calls it every 15 seconds; presence is advice only and locks nothing.
-- @EntityName is one of:
--   'whiteboard'   app.Whiteboard   — Viewer with 'whiteboard:read', shared space allowed
--   'bpmn-diagram' app.BpmnDiagram  — Viewer with 'bpmn:read'
--   'note-tab'     app.NoteTab      — a note page: its note visible to the actor, Viewer with
--                                     'notes:read', shared space allowed
--   'meeting'      app.Meeting      — its minutes: visible to the actor, Viewer with 'meetings:read'
-- each the same check the record's own GetById makes (dbo.usp_Project_AssertAccess,
-- dbo.ufn_Visibility_CanSee). A missing or hidden record is NOT_FOUND 50001.
-- Upserts the row for (@EntityName, @EntityId, actor, @ClientId) with @Mode 'view' or 'edit', keeps
-- at most 20 open tabs per person (the oldest goes), and prunes rows not renewed for 45 seconds.
-- Answers one row per person with the record open now, the actor included: UserId, DisplayName,
-- Mode ('edit' when any of their tabs edits) and LastSeenUtc. Never an email. Not audited: a
-- heartbeat changes no record.
-- THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_EditSession_Heartbeat
    @ActorUserId INT,
    @EntityName  NVARCHAR(50),
    @EntityId    INT,
    @ClientId    UNIQUEIDENTIFIER,
    @Mode        VARCHAR(4)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @EntityName IS NULL OR @EntityName NOT IN (N'whiteboard', N'bpmn-diagram', N'note-tab', N'meeting')
        THROW 50004, N'VALIDATION:Presence is shown for whiteboards, diagrams, note pages and meeting minutes', 1;
    IF @EntityId IS NULL OR @ClientId IS NULL
        THROW 50004, N'VALIDATION:Say which record and which tab', 1;
    IF @Mode IS NULL OR @Mode NOT IN ('view', 'edit')
        THROW 50004, N'VALIDATION:Mode must be view or edit', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @Found BIT = 0, @RowProjectId INT, @Scope VARCHAR(10);

    IF @EntityName = N'whiteboard'
    BEGIN
        SELECT @Found = 1, @RowProjectId = ProjectId
        FROM app.Whiteboard
        WHERE WhiteboardId = @EntityId AND IsDeleted = 0;
        IF @Found = 0
            THROW 50001, N'NOT_FOUND:Whiteboard not found', 1;

        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @Permission = N'whiteboard:read', @AllowProjectless = 1;
    END
    ELSE IF @EntityName = N'bpmn-diagram'
    BEGIN
        SELECT @Found = 1, @RowProjectId = ProjectId
        FROM app.BpmnDiagram
        WHERE BpmnDiagramId = @EntityId AND IsDeleted = 0;
        IF @Found = 0 OR @RowProjectId IS NULL
            THROW 50001, N'NOT_FOUND:Diagram not found', 1;

        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @Permission = N'bpmn:read', @AllowProjectless = 0;
    END
    ELSE IF @EntityName = N'note-tab'
    BEGIN
        SELECT @Found = 1, @RowProjectId = n.ProjectId, @Scope = n.VisibilityScope
        FROM app.NoteTab AS t
        JOIN app.Note AS n ON n.NoteId = t.NoteId AND n.IsDeleted = 0
        WHERE t.NoteTabId = @EntityId AND t.IsDeleted = 0;
        IF @Found = 0
           OR (@RowProjectId IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0))
           OR EXISTS (SELECT 1
                      FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @Scope)
                      WHERE CanSee = 0)
            THROW 50001, N'NOT_FOUND:Note page not found', 1;

        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @Permission = N'notes:read', @AllowProjectless = 1;
    END
    ELSE
    BEGIN
        SELECT @Found = 1, @RowProjectId = ProjectId, @Scope = VisibilityScope
        FROM app.Meeting
        WHERE MeetingId = @EntityId AND IsDeleted = 0;
        IF @Found = 0
           OR EXISTS (SELECT 1
                      FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @Scope)
                      WHERE CanSee = 0)
            THROW 50001, N'NOT_FOUND:Meeting not found', 1;

        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @Permission = N'meetings:read', @AllowProjectless = 0;
    END;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();
    DECLARE @Cutoff DATETIME2 = DATEADD(SECOND, -45, @Now);

    BEGIN TRAN;

    UPDATE app.EditSession WITH (UPDLOCK, SERIALIZABLE)
    SET Mode = @Mode, LastSeenUtc = @Now
    WHERE EntityName = @EntityName AND EntityId = @EntityId
      AND UserId = @ActorUserId AND ClientId = @ClientId;

    IF @@ROWCOUNT = 0
    BEGIN
        INSERT INTO app.EditSession (EntityName, EntityId, UserId, ClientId, Mode, LastSeenUtc)
        VALUES (@EntityName, @EntityId, @ActorUserId, @ClientId, @Mode, @Now);

        DELETE FROM app.EditSession
        WHERE UserId = @ActorUserId
          AND EditSessionId NOT IN (SELECT TOP (20) s.EditSessionId
                                    FROM app.EditSession AS s
                                    WHERE s.UserId = @ActorUserId
                                    ORDER BY s.LastSeenUtc DESC, s.EditSessionId DESC);
    END;

    COMMIT;

    DELETE TOP (500) FROM app.EditSession WITH (READPAST)
    WHERE LastSeenUtc < @Cutoff;

    SELECT s.UserId,
           u.DisplayName,
           CAST(CASE WHEN MAX(CASE WHEN s.Mode = 'edit' THEN 1 ELSE 0 END) = 1 THEN 'edit' ELSE 'view' END
                AS VARCHAR(4)) AS Mode,
           MAX(s.LastSeenUtc) AS LastSeenUtc
    FROM app.EditSession AS s
    JOIN auth.[User] AS u ON u.UserId = s.UserId
    WHERE s.EntityName = @EntityName AND s.EntityId = @EntityId
      AND s.LastSeenUtc >= @Cutoff
    GROUP BY s.UserId, u.DisplayName
    ORDER BY u.DisplayName, s.UserId;
END;
GO
