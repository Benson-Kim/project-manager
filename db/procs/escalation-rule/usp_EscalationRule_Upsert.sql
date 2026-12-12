-- usp_EscalationRule_Upsert — turn one kind of escalation on or off for a project, or change its
-- threshold (ADR-0091). The first save of a kind makes its row (@RowVer NULL); every later save
-- passes the row's @RowVer, so a stale screen answers 409 instead of overwriting a colleague.
-- budget_threshold takes ThresholdPct (1 to 999.99) and no days; every other kind takes
-- ThresholdDays (0 to 365) and no percentage, except stage_outside_tolerance, which reads each
-- stage's own tolerances and takes neither. That one is read on PRINCE2 projects only, so it can be
-- switched on only there; switching it off is always allowed.
-- Access: Manager on the project. Audited. Answers with the kind's row (as usp_EscalationRule_List).
-- THROW 50002 CONFLICT, 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_EscalationRule_Upsert
    @ActorUserId   INT,
    @ProjectId     INT,
    @RuleKind      NVARCHAR(40),
    @IsEnabled     BIT,
    @ThresholdDays INT           = NULL,
    @ThresholdPct  DECIMAL(5, 2) = NULL,
    @RowVer        BIGINT        = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @RuleKind IS NULL OR @RuleKind NOT IN (N'milestone_overdue', N'deliverable_due_soon',
                                              N'supplier_contract_expiring', N'budget_threshold',
                                              N'meeting_action_overdue', N'risk_overdue', N'board_card_overdue',
                                              N'stage_outside_tolerance')
        THROW 50004, N'VALIDATION:Unknown escalation', 1;
    IF @IsEnabled IS NULL
        THROW 50004, N'VALIDATION:Choose on or off', 1;
    IF @RuleKind = N'budget_threshold'
       AND (@ThresholdDays IS NOT NULL OR @ThresholdPct IS NULL OR @ThresholdPct < 1 OR @ThresholdPct > 999.99)
        THROW 50004, N'VALIDATION:Enter a budget share between 1 and 999.99 percent', 1;
    IF @RuleKind = N'stage_outside_tolerance'
       AND (@ThresholdDays IS NOT NULL OR @ThresholdPct IS NOT NULL)
        THROW 50004, N'VALIDATION:This escalation takes no threshold', 1;
    IF @RuleKind NOT IN (N'budget_threshold', N'stage_outside_tolerance')
       AND (@ThresholdPct IS NOT NULL OR @ThresholdDays IS NULL OR @ThresholdDays < 0 OR @ThresholdDays > 365)
        THROW 50004, N'VALIDATION:Enter a number of days between 0 and 365', 1;

    BEGIN TRAN;

    DECLARE @Locked INT, @GovernanceMode NVARCHAR(20);
    SELECT @Locked = ProjectId, @GovernanceMode = GovernanceMode
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @AllowProjectless = 0;

    IF @RuleKind = N'stage_outside_tolerance' AND @IsEnabled = 1 AND @GovernanceMode <> N'PRINCE2'
        THROW 50004, N'VALIDATION:Stage tolerance escalation is for projects run with PRINCE2', 1;

    DECLARE @Id INT, @CurrentVer BIGINT, @Before NVARCHAR(MAX);
    SELECT @Id = EscalationRuleId,
           @CurrentVer = CAST(RowVer AS BIGINT),
           @Before = (SELECT r.RuleKind, r.IsEnabled, r.ThresholdDays, r.ThresholdPct
                      FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM app.EscalationRule AS r WITH (UPDLOCK, HOLDLOCK)
    WHERE r.ProjectId = @ProjectId AND r.RuleKind = @RuleKind;

    IF @Id IS NULL
    BEGIN
        IF @RowVer IS NOT NULL
            THROW 50002, N'CONFLICT:This setting changed since you opened it. Reload and try again', 1;

        INSERT INTO app.EscalationRule (ProjectId, RuleKind, IsEnabled, ThresholdDays, ThresholdPct, CreatedBy)
        VALUES (@ProjectId, @RuleKind, @IsEnabled, @ThresholdDays, @ThresholdPct, @ActorUserId);
        SET @Id = SCOPE_IDENTITY();

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, @ProjectId, N'Create', N'app.EscalationRule', CAST(@Id AS NVARCHAR(64)), @RuleKind,
                (SELECT @RuleKind AS RuleKind, @IsEnabled AS IsEnabled, @ThresholdDays AS ThresholdDays,
                        @ThresholdPct AS ThresholdPct
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));
    END
    ELSE
    BEGIN
        UPDATE app.EscalationRule
        SET IsEnabled     = @IsEnabled,
            ThresholdDays = @ThresholdDays,
            ThresholdPct  = @ThresholdPct,
            UpdatedAtUtc  = SYSUTCDATETIME(),
            UpdatedBy     = @ActorUserId
        WHERE EscalationRuleId = @Id
          AND @RowVer IS NOT NULL
          AND CAST(RowVer AS BIGINT) = @RowVer;
        IF @@ROWCOUNT = 0
            THROW 50002, N'CONFLICT:This setting changed since you opened it. Reload and try again', 1;

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        VALUES (@ActorUserId, @ProjectId, N'Update', N'app.EscalationRule', CAST(@Id AS NVARCHAR(64)), @RuleKind, @Before,
                (SELECT @RuleKind AS RuleKind, @IsEnabled AS IsEnabled, @ThresholdDays AS ThresholdDays,
                        @ThresholdPct AS ThresholdPct
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));
    END;

    COMMIT;

    SELECT r.EscalationRuleId, r.ProjectId, r.RuleKind, r.IsEnabled, r.ThresholdDays, r.ThresholdPct,
           CAST(r.RowVer AS BIGINT) AS RowVer
    FROM app.EscalationRule AS r
    WHERE r.EscalationRuleId = @Id;
END;
GO
