-- usp_RequirementCanvas_SetLanes — put a canvas into swim lane mode, change its lanes, or take it out.
--   @LanesJson is one document, {"lanes":[{"id","name"}],"assignment":{"<card>":"<lane id>"},"issued":N}, and
--   NULL takes the canvas out of swim lane mode. The document is stored as sent: which cards sit in
--   which lane is the user's own arrangement, and cards no longer on the canvas are dropped by the
--   reader, so this proc checks the shape and the size and nothing else.
-- Access: Contributor + requirements:update. The project comes from the row. A stale @RowVer answers
--   409, so two people changing the lanes at once never overwrite each other. The answer carries the
--   new RowVer, because the next lane change from the same page needs it.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RequirementCanvas_SetLanes
    @RequirementCanvasId INT,
    @LanesJson           NVARCHAR(MAX) = NULL,
    @RowVer              BIGINT,
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT, @CurrentVer BIGINT, @OldLanes NVARCHAR(MAX), @CanvasName NVARCHAR(255);
    SELECT @RowProjectId = ProjectId, @CurrentVer = CAST(RowVer AS BIGINT), @OldLanes = LanesJson,
           @CanvasName = NULLIF(LEFT(Name, 255), N'')
    FROM app.RequirementCanvas
    WHERE RequirementCanvasId = @RequirementCanvasId AND IsDeleted = 0;
    IF @RowProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Canvas not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'requirements:update', @AllowProjectless = 0;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Canvas was modified by someone else', 1;

    IF @LanesJson IS NOT NULL
    BEGIN
        IF ISJSON(@LanesJson) <> 1 OR LEFT(LTRIM(@LanesJson), 1) <> N'{'
            THROW 50004, N'VALIDATION:Lanes must be a JSON object', 1;

        IF LEN(@LanesJson) > 400000
            THROW 50004, N'VALIDATION:The lanes are too large', 1;

        IF LEFT(LTRIM(ISNULL(JSON_QUERY(@LanesJson, N'$.lanes'), N'')), 1) <> N'['
           OR LEFT(LTRIM(ISNULL(JSON_QUERY(@LanesJson, N'$.assignment'), N'')), 1) <> N'{'
           OR TRY_CAST(JSON_VALUE(@LanesJson, N'$.issued') AS INT) IS NULL
            THROW 50004, N'VALIDATION:Lanes need a list of lanes, an assignment and a counter', 1;

        IF (SELECT COUNT(*) FROM OPENJSON(@LanesJson, N'$.lanes')) > 2000
            THROW 50004, N'VALIDATION:At most 2,000 lanes are allowed', 1;
    END;

    BEGIN TRAN;

    UPDATE app.RequirementCanvas SET
        LanesJson    = @LanesJson,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE RequirementCanvasId = @RequirementCanvasId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Canvas was modified by someone else', 1;

    DECLARE @OldCount INT = CASE WHEN @OldLanes IS NULL THEN NULL
                                 ELSE (SELECT COUNT(*) FROM OPENJSON(@OldLanes, N'$.lanes')) END,
            @NewCount INT = CASE WHEN @LanesJson IS NULL THEN NULL
                                 ELSE (SELECT COUNT(*) FROM OPENJSON(@LanesJson, N'$.lanes')) END;

    IF @OldCount IS NOT NULL OR @NewCount IS NOT NULL
        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        VALUES (@ActorUserId, @RowProjectId, N'Update', N'app.RequirementCanvas',
                CAST(@RequirementCanvasId AS NVARCHAR(64)),
                @CanvasName,
                (SELECT @OldCount AS laneCount FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
                (SELECT @NewCount AS laneCount FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    SELECT @RowProjectId AS ProjectId,
           (SELECT CAST(RowVer AS BIGINT) FROM app.RequirementCanvas
            WHERE RequirementCanvasId = @RequirementCanvasId) AS RowVer;
END;
GO
