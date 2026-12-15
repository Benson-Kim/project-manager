-- usp_Project_SetGovernanceMode — opt one project in to, or out of, the PRINCE2 governance surfaces,
--   with the two settings that belong to that choice: its short code, which generated document
--   numbers carry, and the tailoring notes that say how the method was adapted here.
--   * Project Manager level, which a workspace Admin also holds (ADR-0021). The project's own team
--     and charter never take per-person overrides, so no @Permission is passed.
--   * Switching back to 'Standard' hides the extra surfaces and keeps every governance record: a
--     project turned off and on again finds its stages, registers and reports where it left them.
--   * @RowVer is the project as read; a mismatch is CONFLICT 50002.
--   Values outside the two modes are VALIDATION 50004, as is a code longer than 32 characters or
--   holding anything but letters, digits, dots, hyphens and underscores.
-- Audits in-transaction with ProjectId and the project's name, and returns the project's
--   governance columns with its new RowVer.
-- Entity app.Project. Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_SetGovernanceMode
    @ProjectId       INT,
    @GovernanceMode  NVARCHAR(20),
    @ProjectCode     NVARCHAR(64) = NULL,
    @TailoringNotes  NVARCHAR(MAX) = NULL,
    @RowVer          BIGINT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @AllowProjectless = 0;

    IF @GovernanceMode IS NULL OR @GovernanceMode NOT IN (N'Standard', N'PRINCE2')
        THROW 50004, N'VALIDATION:Pick a governance mode', 1;

    SET @ProjectCode = NULLIF(LTRIM(RTRIM(ISNULL(@ProjectCode, N''))), N'');
    IF LEN(@ProjectCode) > 32
       OR PATINDEX(N'%[^-A-Za-z0-9._]%', @ProjectCode COLLATE Latin1_General_BIN2) > 0
        THROW 50004, N'VALIDATION:ProjectCode must be up to 32 letters, digits, dots, hyphens or underscores', 1;
    SET @TailoringNotes = NULLIF(@TailoringNotes, N'');

    BEGIN TRAN;

    DECLARE @Locked INT, @ProjectName NVARCHAR(255);
    SELECT @Locked = ProjectId, @ProjectName = ProjectName
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @Locked IS NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Project not found', 1;
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;
    END

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT [GovernanceMode], [ProjectCode], [TailoringNotes]
         FROM app.Project WHERE ProjectId = @ProjectId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Project
    SET [GovernanceMode] = @GovernanceMode,
        [ProjectCode]    = @ProjectCode,
        [TailoringNotes] = @TailoringNotes,
        UpdatedAtUtc     = SYSUTCDATETIME(),
        UpdatedBy        = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'SetGovernanceMode', N'app.Project', CAST(@ProjectId AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@ProjectName)), 255), N''), @Before,
            (SELECT [GovernanceMode], [ProjectCode], [TailoringNotes]
             FROM app.Project WHERE ProjectId = @ProjectId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT ProjectId,
           [GovernanceMode],
           [ProjectCode],
           [TailoringNotes],
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Project
    WHERE ProjectId = @ProjectId;
END;
GO
