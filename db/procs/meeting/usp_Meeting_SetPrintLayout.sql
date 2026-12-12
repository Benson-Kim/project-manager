-- usp_Meeting_SetPrintLayout — save how one meeting's minutes print (ADR-0092). @LayoutJson NULL
-- returns the meeting to the default template; otherwise it passes
-- internal.usp_MinutesPrintTemplate_AssertLayout.
-- Access: the same as saving the minutes (usp_MeetingMinutesSection_Save): the meeting must be visible
-- to the actor, then Contributor on its project or a per-person grant (meetings:update).
-- Concurrency: @RowVer must be the meeting's current version (CONFLICT 50002).
-- Audited in-transaction with the meeting's subject. The layout is not searchable text, so the
-- meeting's search row is left as it is. Answers with MeetingId, PrintLayoutJson and the new RowVer.
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW, 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Meeting_SetPrintLayout
    @ActorUserId INT,
    @MeetingId   INT,
    @LayoutJson  NVARCHAR(MAX) = NULL,
    @RowVer      BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @LayoutJson IS NOT NULL
        EXEC internal.usp_MinutesPrintTemplate_AssertLayout @LayoutJson = @LayoutJson;

    DECLARE @RowProjectId INT, @Scope VARCHAR(10);
    SELECT @RowProjectId = ProjectId, @Scope = VisibilityScope
    FROM app.Meeting WHERE MeetingId = @MeetingId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @Scope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'meetings:update', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @CurrentVer BIGINT, @Subject NVARCHAR(255), @BeforeSet BIT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @Subject = [Subject],
           @BeforeSet = CASE WHEN PrintLayoutJson IS NULL THEN 0 ELSE 1 END
    FROM app.Meeting WITH (UPDLOCK, HOLDLOCK)
    WHERE MeetingId = @MeetingId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Meeting not found', 1;
    IF @RowVer IS NULL OR @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Meeting was modified by someone else', 1;

    UPDATE app.Meeting
    SET PrintLayoutJson = @LayoutJson,
        UpdatedAtUtc    = SYSUTCDATETIME(),
        UpdatedBy       = @ActorUserId
    WHERE MeetingId = @MeetingId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Meeting was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @RowProjectId, N'Update', N'app.Meeting', CAST(@MeetingId AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@Subject)), 255), N''),
            (SELECT @BeforeSet AS PrintLayoutSet FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            (SELECT CAST(CASE WHEN @LayoutJson IS NULL THEN 0 ELSE 1 END AS BIT) AS PrintLayoutSet
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT MeetingId,
           PrintLayoutJson,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Meeting
    WHERE MeetingId = @MeetingId;
END;
GO
