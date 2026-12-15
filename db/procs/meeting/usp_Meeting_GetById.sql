-- usp_Meeting_GetById — one live app.Meeting row (module #10, ADR-0028).
-- THROW 50001 NOT_FOUND when absent or deleted; the actor needs Viewer on its project
-- (dbo.usp_Project_AssertAccess, FORBIDDEN_ROW 50003). A meeting without a project is Admin-only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Meeting_GetById
    @MeetingId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10);
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope FROM app.Meeting WHERE MeetingId = @MeetingId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'meetings:read', @AllowProjectless = 0;

    SELECT MeetingId,
           [ProjectId],
           [Subject],
           [Objective],
           [DateReceived],
           [Description],
           [Location],
           [StartDate],
           [StartTime],
           [EndTime],
           [Conclusion],
           [NextMeeting],
           [FollowupAction],
           [MeetingFormat],
           [MeetingLink],
           [NextMeetingLink],
           VisibilityScope,
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer,
           PrintLayoutJson
    FROM app.Meeting
    WHERE MeetingId = @MeetingId AND IsDeleted = 0;
END;
GO
