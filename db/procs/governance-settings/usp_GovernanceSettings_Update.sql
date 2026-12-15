-- usp_GovernanceSettings_Update — save the workspace governance settings. App-wide, so Admin only
--   (FORBIDDEN_ROW 50003), the same rule the dropdown lists and the link rules follow.
--   * @RowVer is the row as read; a mismatch is CONFLICT 50002, so two Admins cannot silently
--     overwrite each other.
--   * The prefix, pattern, link base and footer notice are stored as written, trimmed. Any of them
--     may be empty: an empty prefix collapses out of a document number, an empty link base leaves
--     the document link off altogether.
--   * @DocumentNumberPattern must keep {SEQ}, or two documents could be given the same number, and
--     its longest number must fit the register's 120 characters, so the sequence is never cut
--     off: the other characters, plus 32 for each {PREFIX}, 40 for each {PROJECT} (the code, or
--     the first 40 characters of the name, as usp_GovernanceReport_CreateDraft takes it), 3 for
--     each {CODE} and 10 for each {SEQ}.
--   * @DocumentLinkBase is empty or an http(s) address, so a document never carries another kind
--     of link.
--   Every rule failure is VALIDATION 50004.
-- Audits in-transaction and returns the saved row in the shape of dbo.usp_GovernanceSettings_Get.
-- Entity app.GovernanceSettings. Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceSettings_Update
    @DefaultGovernanceMode          NVARCHAR(20),
    @DocumentPrefix                 NVARCHAR(32),
    @DocumentNumberPattern          NVARCHAR(120),
    @DocumentLinkBase               NVARCHAR(500),
    @ReportFooterNotice             NVARCHAR(500),
    @IncludeOverviewAdviceByDefault BIT,
    @RowVer                         BIGINT,
    @ActorUserId                    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole IS NULL OR @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can change the governance settings', 1;

    SET @DocumentPrefix = LTRIM(RTRIM(ISNULL(@DocumentPrefix, N'')));
    SET @DocumentNumberPattern = LTRIM(RTRIM(ISNULL(@DocumentNumberPattern, N'')));
    SET @DocumentLinkBase = LTRIM(RTRIM(ISNULL(@DocumentLinkBase, N'')));
    SET @ReportFooterNotice = LTRIM(RTRIM(ISNULL(@ReportFooterNotice, N'')));

    IF @DefaultGovernanceMode IS NULL OR @DefaultGovernanceMode NOT IN (N'Standard', N'PRINCE2')
        THROW 50004, N'VALIDATION:Pick a governance mode', 1;
    IF @IncludeOverviewAdviceByDefault IS NULL
        THROW 50004, N'VALIDATION:Say whether the overview advice is included', 1;
    IF @DocumentNumberPattern = N''
        THROW 50004, N'VALIDATION:A document numbering pattern is required', 1;
    IF CHARINDEX(N'{SEQ}', @DocumentNumberPattern) = 0
        THROW 50004, N'VALIDATION:The numbering pattern must include {SEQ}', 1;

    DECLARE @PatternLength INT = LEN(@DocumentNumberPattern);
    DECLARE @Longest INT =
        LEN(REPLACE(REPLACE(REPLACE(REPLACE(@DocumentNumberPattern,
            N'{PREFIX}', N''), N'{PROJECT}', N''), N'{CODE}', N''), N'{SEQ}', N''))
        + 32 * ((@PatternLength - LEN(REPLACE(@DocumentNumberPattern, N'{PREFIX}', N''))) / 8)
        + 40 * ((@PatternLength - LEN(REPLACE(@DocumentNumberPattern, N'{PROJECT}', N''))) / 9)
        + 3 * ((@PatternLength - LEN(REPLACE(@DocumentNumberPattern, N'{CODE}', N''))) / 6)
        + 10 * ((@PatternLength - LEN(REPLACE(@DocumentNumberPattern, N'{SEQ}', N''))) / 5);
    IF @Longest > 120
        THROW 50004, N'VALIDATION:The numbering pattern can make a document number longer than 120 characters', 1;
    IF @DocumentLinkBase <> N''
       AND ((@DocumentLinkBase NOT LIKE N'https://_%' AND @DocumentLinkBase NOT LIKE N'http://_%')
            OR PATINDEX(N'%[ <>"' + NCHAR(9) + NCHAR(10) + NCHAR(13) + N']%', @DocumentLinkBase) > 0)
        THROW 50004, N'VALIDATION:The document link must start with http:// or https://', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT DefaultGovernanceMode, DocumentPrefix, DocumentNumberPattern, DocumentLinkBase,
                ReportFooterNotice, IncludeOverviewAdviceByDefault
         FROM app.GovernanceSettings WHERE SettingsId = 1
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    BEGIN TRAN;

    UPDATE app.GovernanceSettings
    SET DefaultGovernanceMode          = @DefaultGovernanceMode,
        DocumentPrefix                 = @DocumentPrefix,
        DocumentNumberPattern          = @DocumentNumberPattern,
        DocumentLinkBase               = @DocumentLinkBase,
        ReportFooterNotice             = @ReportFooterNotice,
        IncludeOverviewAdviceByDefault = @IncludeOverviewAdviceByDefault,
        UpdatedAtUtc                   = SYSUTCDATETIME(),
        UpdatedBy                      = @ActorUserId
    WHERE SettingsId = 1
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.GovernanceSettings WHERE SettingsId = 1)
            THROW 50001, N'NOT_FOUND:Governance settings not found', 1;
        THROW 50002, N'CONFLICT:The settings were changed by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.GovernanceSettings', N'1', @Before,
            (SELECT DefaultGovernanceMode, DocumentPrefix, DocumentNumberPattern, DocumentLinkBase,
                    ReportFooterNotice, IncludeOverviewAdviceByDefault
             FROM app.GovernanceSettings WHERE SettingsId = 1
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    EXEC dbo.usp_GovernanceSettings_Get @ActorUserId = @ActorUserId;
END;
GO
