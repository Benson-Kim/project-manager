-- usp_Project_Clone — start a new project from one the actor can read, usually a template (ADR-0092).
-- Access: Viewer on the source project; every part asked for must be readable to the actor there
--   (dbo.ufn_Permission_CanRead; FORBIDDEN_ROW 50003), and only the records the actor can see are
--   copied (dbo.ufn_Visibility_CanSee). Making the project passes the same gate as
--   usp_Project_Create (internal.usp_Project_AssertCreateRoom: at most 200 live projects of one
--   non-Admin creator) and the actor becomes its Manager the same way (internal.usp_Project_AddCreator).
-- @IncludeJson: an object of true/false flags, each optional and false when left out:
--   objectives, deliverables (dates shifted, dependencies and acceptance items kept), requirements
--   (with their traces, and their allocations when deliverables are copied too), financials (the
--   budgets, tax profiles and lines, no amounts and no transactions), boards (columns, phases and
--   cards, no sprints and no history), checklists (columns and items, none done), customColumns
--   (internal.usp_Project_CloneColumns), risks (reopened). Unknown keys or non-boolean values are
--   refused (VALIDATION 50004).
-- The charter (business case, settings, objective alignment) is always copied; people, statuses,
--   the project code and every actual are not. Dates move by @StartDate minus the source start (the
--   project's start, else its earliest work item); @StartDate NULL keeps them.
-- Never copied: actuals, transactions, time entries, audit, files, comments, notifications,
--   alerts, calendar feeds, permission overrides, team members, assignees, owners, baselines,
--   sprints, card history and minutes.
-- Copied records are remapped to their new ids: parents, dependencies, traces, allocations, lines
--   on work items and cards on requirements or work items. A link whose target was not copied is
--   dropped; a card left with no title and no link stays behind.
-- One transaction; the search index and the assignment index are brought in line before it commits.
-- Audited: one Create row for the new project naming its source and what was copied.
-- Answers NewProjectId.
-- THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_Clone
    @ActorUserId     INT,
    @SourceProjectId INT,
    @Name            NVARCHAR(255),
    @StartDate       DATE          = NULL,
    @IncludeJson     NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Name = NULLIF(LTRIM(RTRIM(@Name)), N'');
    IF @Name IS NULL
        THROW 50004, N'VALIDATION:Enter a name for the new project', 1;

    SET @IncludeJson = ISNULL(NULLIF(LTRIM(RTRIM(@IncludeJson)), N''), N'{}');
    IF LEN(@IncludeJson) > 1000 OR ISJSON(@IncludeJson) <> 1 OR LEFT(@IncludeJson, 1) <> N'{'
        THROW 50004, N'VALIDATION:Choose what to copy as a list of true or false choices', 1;
    IF EXISTS (SELECT 1 FROM OPENJSON(@IncludeJson) AS j
               WHERE j.[type] <> 3
                  OR j.[key] COLLATE Latin1_General_BIN2 NOT IN
                     (N'objectives', N'deliverables', N'requirements', N'financials',
                      N'boards', N'checklists', N'customColumns', N'risks'))
        THROW 50004, N'VALIDATION:Choose what to copy from objectives, deliverables, requirements, financials, boards, checklists, customColumns and risks', 1;

    DECLARE @Include TABLE ([Key] NVARCHAR(20) COLLATE Latin1_General_BIN2 PRIMARY KEY);
    INSERT INTO @Include ([Key])
    SELECT DISTINCT j.[key] FROM OPENJSON(@IncludeJson) AS j WHERE j.[value] = N'true';

    DECLARE @Objectives   BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'objectives'), 1, 0),
            @Deliverables BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'deliverables'), 1, 0),
            @Requirements BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'requirements'), 1, 0),
            @Financials   BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'financials'), 1, 0),
            @Boards       BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'boards'), 1, 0),
            @Checklists   BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'checklists'), 1, 0),
            @Columns      BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'customColumns'), 1, 0),
            @Risks        BIT = IIF(EXISTS (SELECT 1 FROM @Include WHERE [Key] = N'risks'), 1, 0);

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @SourceProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @SourceProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer';

    IF EXISTS (
        SELECT 1
        FROM (VALUES (@Objectives, N'objectives'), (@Deliverables, N'key-deliverables'),
                     (@Requirements, N'requirements'), (@Financials, N'financials'),
                     (@Boards, N'boards'), (@Checklists, N'checklists'), (@Risks, N'risks-issues'))
             AS w (Wanted, [Module])
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @SourceProjectId, w.[Module]) AS cr
        WHERE w.Wanted = 1 AND cr.CanRead = 0
    )
        THROW 50003, N'FORBIDDEN_ROW:You cannot read every part of this project you chose to copy', 1;

    DECLARE @TaxProfiles BIT = 0;
    IF @Financials = 1
        SELECT @TaxProfiles = cr.CanRead
        FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @SourceProjectId, N'financial-tax-invoices') AS cr;

    DECLARE @SourceStart DATE =
        COALESCE((SELECT CAST(p.StartDate AS DATE) FROM app.Project AS p WHERE p.ProjectId = @SourceProjectId),
                 (SELECT MIN(CAST(COALESCE(kd.StartDate, kd.Deadline) AS DATE))
                  FROM app.KeyDeliverable AS kd
                  WHERE kd.ProjectId = @SourceProjectId AND kd.IsDeleted = 0));
    DECLARE @Shift INT =
        CASE WHEN @StartDate IS NULL OR @SourceStart IS NULL THEN 0
             ELSE DATEDIFF(DAY, @SourceStart, @StartDate) END;
    IF ABS(@Shift) > 36500
        THROW 50004, N'VALIDATION:The new start date is more than a hundred years from the source project''s start', 1;

    BEGIN TRAN;

    EXEC internal.usp_Project_AssertCreateRoom @ActorUserId = @ActorUserId;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @SourceProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    INSERT INTO app.Project ([ProjectName], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState],
                             [UserImpact], [Mandate], [ExistBusMod], [A1], [DA], [DAS], [DO], [FinancingSource],
                             [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate],
                             [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [RiskLevel],
                             [DoNothing], [AlternativeSolutions], [ExpectedBenefits], [SuccessMetrics], [EstimatedRoi],
                             [ProjectScope], [KeyDependencies], GovernanceMode, TailoringNotes, ProgressRollupMode,
                             WorkingDaysMode, WorkweekMask, IsTemplate, CreatedBy)
    SELECT @Name, CAST(SYSUTCDATETIME() AS DATE), p.[ProblemStatement], p.[CurrentState], p.[FutureState],
           p.[UserImpact], p.[Mandate], p.[ExistBusMod], p.[A1], p.[DA], p.[DAS], p.[DO], p.[FinancingSource],
           p.[FinancingCost], p.[RecurrentCost], p.[PurchaseEquipment], p.[EquipmentNotes],
           COALESCE(CAST(@StartDate AS DATETIME2), DATEADD(DAY, @Shift, p.[StartDate])),
           DATEADD(DAY, @Shift, p.[EndDate]), p.[SimilarProject], p.[ProjectPriority],
           DATEADD(DAY, @Shift, p.[EstimatedCompletionDate]), p.[RiskLevel],
           p.[DoNothing], p.[AlternativeSolutions], p.[ExpectedBenefits], p.[SuccessMetrics], p.[EstimatedRoi],
           p.[ProjectScope], p.[KeyDependencies], p.GovernanceMode, p.TailoringNotes, p.ProgressRollupMode,
           p.WorkingDaysMode, p.WorkweekMask, 0, @ActorUserId
    FROM app.Project AS p
    WHERE p.ProjectId = @SourceProjectId;
    DECLARE @NewId INT = SCOPE_IDENTITY();

    EXEC internal.usp_Project_AddCreator @ProjectId = @NewId, @ActorUserId = @ActorUserId;

    INSERT INTO app.ProjectObjectiveAlignment (ProjectId, Label, CreatedBy)
    SELECT @NewId, a.Label, @ActorUserId
    FROM app.ProjectObjectiveAlignment AS a
    WHERE a.ProjectId = @SourceProjectId;

    IF @Objectives = 1
        INSERT INTO app.Objective (ProjectId, QMeasurable, QSuccess, QAlignmentStrategy, ObjectiveText, CreatedBy)
        SELECT @NewId, o.QMeasurable, o.QSuccess, o.QAlignmentStrategy, o.ObjectiveText, @ActorUserId
        FROM app.Objective AS o
        WHERE o.ProjectId = @SourceProjectId AND o.IsDeleted = 0
        ORDER BY o.ObjectiveId;

    -- Work items go in parent before child, one level per pass, so each child meets its new parent.
    DECLARE @Kd TABLE (OldId INT PRIMARY KEY, ParentId INT NULL);
    DECLARE @KdMap TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL UNIQUE);
    IF @Deliverables = 1
    BEGIN
        INSERT INTO @Kd (OldId, ParentId)
        SELECT kd.KeyDeliverableId, kd.ParentKeyDeliverableId
        FROM app.KeyDeliverable AS kd
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, kd.ProjectId, kd.VisibilityScope) AS vis
        WHERE kd.ProjectId = @SourceProjectId AND kd.IsDeleted = 0 AND vis.CanSee = 1;

        UPDATE k SET ParentId = NULL
        FROM @Kd AS k
        WHERE k.ParentId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM @Kd AS p WHERE p.OldId = k.ParentId);

        WHILE 1 = 1
        BEGIN
            MERGE app.KeyDeliverable AS t
            USING (SELECT kd.KeyDeliverableId, kd.KeyRequirement, kd.Deadline, kd.Priority, kd.RequestedDate,
                          pm.NewId AS NewParentId, kd.SortOrder, kd.StartDate, kd.Color, kd.IsMilestone,
                          kd.Budget, kd.Note, kd.VisibilityScope, kd.PlannedHours
                   FROM @Kd AS k
                   JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = k.OldId
                   LEFT JOIN @KdMap AS pm ON pm.OldId = k.ParentId
                   WHERE NOT EXISTS (SELECT 1 FROM @KdMap AS done WHERE done.OldId = k.OldId)
                     AND (k.ParentId IS NULL OR pm.NewId IS NOT NULL)) AS s
            ON 1 = 0
            WHEN NOT MATCHED THEN
                INSERT (ProjectId, KeyRequirement, Deadline, Priority, RequestedDate, ParentKeyDeliverableId,
                        SortOrder, StartDate, Color, IsMilestone, Budget, Note, VisibilityScope, PlannedHours,
                        CreatedBy)
                VALUES (@NewId, s.KeyRequirement, DATEADD(DAY, @Shift, s.Deadline), s.Priority,
                        DATEADD(DAY, @Shift, s.RequestedDate), s.NewParentId, s.SortOrder,
                        DATEADD(DAY, @Shift, s.StartDate), s.Color, s.IsMilestone, s.Budget, s.Note,
                        s.VisibilityScope, s.PlannedHours, @ActorUserId)
            OUTPUT s.KeyDeliverableId, inserted.KeyDeliverableId INTO @KdMap (OldId, NewId);
            IF @@ROWCOUNT = 0
                BREAK;
        END;

        INSERT INTO app.KeyDeliverableDependency (ProjectId, PredecessorId, SuccessorId, DependencyType, LagDays, CreatedBy)
        SELECT @NewId, pm.NewId, sm.NewId, d.DependencyType, d.LagDays, @ActorUserId
        FROM app.KeyDeliverableDependency AS d
        JOIN @KdMap AS pm ON pm.OldId = d.PredecessorId
        JOIN @KdMap AS sm ON sm.OldId = d.SuccessorId
        WHERE d.ProjectId = @SourceProjectId AND d.IsDeleted = 0;
    END;

    DECLARE @Req TABLE (OldId INT PRIMARY KEY, ParentId INT NULL);
    DECLARE @ReqMap TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL UNIQUE);
    IF @Requirements = 1
    BEGIN
        INSERT INTO @Req (OldId, ParentId)
        SELECT r.RequirementId, r.ParentRequirementId
        FROM app.Requirement AS r
        WHERE r.ProjectId = @SourceProjectId AND r.IsDeleted = 0;

        UPDATE q SET ParentId = NULL
        FROM @Req AS q
        WHERE q.ParentId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM @Req AS p WHERE p.OldId = q.ParentId);

        WHILE 1 = 1
        BEGIN
            MERGE app.Requirement AS t
            USING (SELECT r.RequirementId, r.RequirementType, r.Number, r.Requirement, pm.NewId AS NewParentId,
                          r.MoSCoW, r.AcceptanceCriteria, r.EstimateDays
                   FROM @Req AS q
                   JOIN app.Requirement AS r ON r.RequirementId = q.OldId
                   LEFT JOIN @ReqMap AS pm ON pm.OldId = q.ParentId
                   WHERE NOT EXISTS (SELECT 1 FROM @ReqMap AS done WHERE done.OldId = q.OldId)
                     AND (q.ParentId IS NULL OR pm.NewId IS NOT NULL)) AS s
            ON 1 = 0
            WHEN NOT MATCHED THEN
                INSERT (ProjectId, RequirementType, Number, Requirement, IsMet, ParentRequirementId, MoSCoW,
                        AcceptanceCriteria, EstimateDays, CreatedBy)
                VALUES (@NewId, s.RequirementType, s.Number, s.Requirement, 0, s.NewParentId, s.MoSCoW,
                        s.AcceptanceCriteria, s.EstimateDays, @ActorUserId)
            OUTPUT s.RequirementId, inserted.RequirementId INTO @ReqMap (OldId, NewId);
            IF @@ROWCOUNT = 0
                BREAK;
        END;

        INSERT INTO app.RequirementTrace (ProjectId, RequirementId, ValidatesRequirementId, CreatedBy, Rationale, LinkStatus)
        SELECT @NewId, a.NewId, b.NewId, @ActorUserId, t.Rationale, t.LinkStatus
        FROM app.RequirementTrace AS t
        JOIN @ReqMap AS a ON a.OldId = t.RequirementId
        JOIN @ReqMap AS b ON b.OldId = t.ValidatesRequirementId
        WHERE t.ProjectId = @SourceProjectId;

        INSERT INTO app.RequirementDeliverable (ProjectId, RequirementId, KeyDeliverableId, SortOrder, CreatedBy, Rationale, LinkStatus)
        SELECT @NewId, rm.NewId, km.NewId, rd.SortOrder, @ActorUserId, rd.Rationale, rd.LinkStatus
        FROM app.RequirementDeliverable AS rd
        JOIN @ReqMap AS rm ON rm.OldId = rd.RequirementId
        JOIN @KdMap AS km ON km.OldId = rd.KeyDeliverableId
        WHERE rd.ProjectId = @SourceProjectId;
    END;

    DECLARE @FinMap TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL);
    DECLARE @TaxMap TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL);
    IF @Financials = 1
    BEGIN
        MERGE app.Financial AS t
        USING (SELECT f.FinancialId, f.Acquisition, f.GlGrandLivre, f.BudgetEnvelope, f.Budget, f.SpendBy,
                      f.RecurrentFees, f.ContractTimeframe, f.Title, f.TemplateName, f.FirstFiscalYear,
                      f.HorizonYears, f.FiscalYearStartMonth, f.EscalationRate, f.FlagThresholdRate,
                      f.CostCategories, f.FundingSources, f.BudgetIncludesTax, f.CurrencyCode
               FROM app.Financial AS f
               WHERE f.ProjectId = @SourceProjectId AND f.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, Acquisition, GlGrandLivre, BudgetEnvelope, Budget, SpendBy, RecurrentFees,
                    ContractTimeframe, Title, TemplateName, FirstFiscalYear, HorizonYears, FiscalYearStartMonth,
                    EscalationRate, FlagThresholdRate, CostCategories, FundingSources, BudgetIncludesTax,
                    CurrencyCode, CreatedBy)
            VALUES (@NewId, s.Acquisition, s.GlGrandLivre, s.BudgetEnvelope, s.Budget, s.SpendBy, s.RecurrentFees,
                    s.ContractTimeframe, s.Title, s.TemplateName, s.FirstFiscalYear, s.HorizonYears,
                    s.FiscalYearStartMonth, s.EscalationRate, s.FlagThresholdRate, s.CostCategories,
                    s.FundingSources, s.BudgetIncludesTax, s.CurrencyCode, @ActorUserId)
        OUTPUT s.FinancialId, inserted.FinancialId INTO @FinMap (OldId, NewId);

        IF @TaxProfiles = 1
        BEGIN
            MERGE app.FinancialTaxProfile AS t
            USING (SELECT tp.FinancialTaxProfileId, fm.NewId AS NewFinancialId, tp.[Name], tp.Rate, tp.SortOrder
                   FROM app.FinancialTaxProfile AS tp
                   JOIN @FinMap AS fm ON fm.OldId = tp.FinancialId
                   WHERE tp.IsDeleted = 0) AS s
            ON 1 = 0
            WHEN NOT MATCHED THEN
                INSERT (FinancialId, [Name], Rate, SortOrder, CreatedBy)
                VALUES (s.NewFinancialId, s.[Name], s.Rate, s.SortOrder, @ActorUserId)
            OUTPUT s.FinancialTaxProfileId, inserted.FinancialTaxProfileId INTO @TaxMap (OldId, NewId);

            INSERT INTO app.FinancialTaxProfileRate (FinancialTaxProfileId, FromFiscalYear, Rate)
            SELECT tm.NewId, r.FromFiscalYear, r.Rate
            FROM app.FinancialTaxProfileRate AS r
            JOIN @TaxMap AS tm ON tm.OldId = r.FinancialTaxProfileId;
        END;

        INSERT INTO app.FinancialLine (FinancialId, [Section], [Description], CostCategory, FundingSource, Supplier,
                                       GlAccount, FinancialTaxProfileId, IsRecurrent, Comments, SortOrder,
                                       KeyDeliverableId, CreatedBy)
        SELECT fm.NewId, l.[Section], l.[Description], l.CostCategory, l.FundingSource, l.Supplier,
               l.GlAccount, tm.NewId, l.IsRecurrent, l.Comments, l.SortOrder, km.NewId, @ActorUserId
        FROM app.FinancialLine AS l
        JOIN @FinMap AS fm ON fm.OldId = l.FinancialId
        LEFT JOIN @TaxMap AS tm ON tm.OldId = l.FinancialTaxProfileId
        LEFT JOIN @KdMap AS km ON km.OldId = l.KeyDeliverableId
        WHERE l.IsDeleted = 0;
    END;

    DECLARE @BoardMap TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL);
    DECLARE @ColumnMap TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL);
    IF @Boards = 1
    BEGIN
        MERGE app.Board AS t
        USING (SELECT b.BoardId, b.[Name], b.[Description], b.SyncDeliverableStatus
               FROM app.Board AS b
               WHERE b.ProjectId = @SourceProjectId AND b.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, [Name], [Description], SyncDeliverableStatus, CreatedBy)
            VALUES (@NewId, s.[Name], s.[Description], s.SyncDeliverableStatus, @ActorUserId)
        OUTPUT s.BoardId, inserted.BoardId INTO @BoardMap (OldId, NewId);

        MERGE app.BoardColumn AS t
        USING (SELECT c.BoardColumnId, bm.NewId AS NewBoardId, c.[Name], c.Category, c.WipLimit, c.SortOrder,
                      c.MappedDeliverableStatus
               FROM app.BoardColumn AS c
               JOIN @BoardMap AS bm ON bm.OldId = c.BoardId
               WHERE c.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (BoardId, [Name], Category, WipLimit, SortOrder, MappedDeliverableStatus, CreatedBy)
            VALUES (s.NewBoardId, s.[Name], s.Category, s.WipLimit, s.SortOrder, s.MappedDeliverableStatus, @ActorUserId)
        OUTPUT s.BoardColumnId, inserted.BoardColumnId INTO @ColumnMap (OldId, NewId);

        INSERT INTO app.BoardPhase (BoardId, [Name], StartDate, EndDate, SortOrder, CreatedBy)
        SELECT bm.NewId, ph.[Name], DATEADD(DAY, @Shift, ph.StartDate), DATEADD(DAY, @Shift, ph.EndDate),
               ph.SortOrder, @ActorUserId
        FROM app.BoardPhase AS ph
        JOIN @BoardMap AS bm ON bm.OldId = ph.BoardId
        WHERE ph.IsDeleted = 0;

        INSERT INTO app.BoardCard (BoardId, BoardColumnId, RequirementId, KeyDeliverableId, Title, Notes, DueDate,
                                   StoryPoints, Color, SortKey, CreatedBy)
        SELECT bm.NewId, cm.NewId, rm.NewId, km.NewId, c.Title, c.Notes, DATEADD(DAY, @Shift, c.DueDate),
               c.StoryPoints, c.Color, c.SortKey, @ActorUserId
        FROM app.BoardCard AS c
        JOIN @BoardMap AS bm ON bm.OldId = c.BoardId
        JOIN @ColumnMap AS cm ON cm.OldId = c.BoardColumnId
        LEFT JOIN @ReqMap AS rm ON rm.OldId = c.RequirementId
        LEFT JOIN @KdMap AS km ON km.OldId = c.KeyDeliverableId
        WHERE c.IsDeleted = 0
          AND (c.Title IS NOT NULL OR rm.NewId IS NOT NULL OR km.NewId IS NOT NULL);
    END;

    DECLARE @ChecklistMap TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL);
    IF @Checklists = 1
    BEGIN
        MERGE app.Checklist AS t
        USING (SELECT c.ChecklistId, c.[Name]
               FROM app.Checklist AS c
               WHERE c.ProjectId = @SourceProjectId AND c.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, [Name], CreatedBy)
            VALUES (@NewId, s.[Name], @ActorUserId)
        OUTPUT s.ChecklistId, inserted.ChecklistId INTO @ChecklistMap (OldId, NewId);

        INSERT INTO app.ChecklistColumn (ChecklistId, ProjectId, [Name], Kind, ActionKind, SortOrder, CreatedBy)
        SELECT cm.NewId, @NewId, c.[Name], c.Kind, c.ActionKind, c.SortOrder, @ActorUserId
        FROM app.ChecklistColumn AS c
        JOIN @ChecklistMap AS cm ON cm.OldId = c.ChecklistId
        WHERE c.IsDeleted = 0;

        INSERT INTO app.ChecklistItem (ChecklistId, ProjectId, Title, IsDone, SortOrder, StartDate, DueDate,
                                       Priority, Notes, CreatedBy)
        SELECT cm.NewId, @NewId, i.Title, 0, i.SortOrder, DATEADD(DAY, @Shift, i.StartDate),
               DATEADD(DAY, @Shift, i.DueDate), i.Priority, i.Notes, @ActorUserId
        FROM app.ChecklistItem AS i
        JOIN @ChecklistMap AS cm ON cm.OldId = i.ChecklistId
        WHERE i.IsDeleted = 0;
    END;

    IF @Columns = 1
        EXEC internal.usp_Project_CloneColumns
             @SourceProjectId = @SourceProjectId, @NewProjectId = @NewId, @ActorUserId = @ActorUserId;

    DECLARE @RiskCount INT = 0;
    IF @Risks = 1
    BEGIN
        INSERT INTO app.RiskIssue ([ProjectId], [Description], [Category], [DateIdentified], [Status], [Priority],
                                   [Impact], [Probability], [MitigationPlan], [DueDate], VisibilityScope, CreatedBy)
        SELECT @NewId, ri.[Description], ri.[Category], DATEADD(DAY, @Shift, ri.[DateIdentified]), N'Open',
               ri.[Priority], ri.[Impact], ri.[Probability], ri.[MitigationPlan], DATEADD(DAY, @Shift, ri.[DueDate]),
               ri.VisibilityScope, @ActorUserId
        FROM app.RiskIssue AS ri
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, ri.ProjectId, ri.VisibilityScope) AS vis
        WHERE ri.ProjectId = @SourceProjectId AND ri.IsDeleted = 0 AND vis.CanSee = 1;
        SET @RiskCount = @@ROWCOUNT;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @NewId, N'Create', N'app.Project', CAST(@NewId AS NVARCHAR(64)),
            NULLIF(LEFT(@Name, 255), N''),
            (SELECT p.ProjectId, p.ProjectName, p.StartDate,
                    @SourceProjectId AS ClonedFromProjectId,
                    (SELECT STRING_AGG(i.[Key], N',') FROM @Include AS i) AS Included,
                    (SELECT COUNT(*) FROM @KdMap) AS KeyDeliverables,
                    (SELECT COUNT(*) FROM @ReqMap) AS Requirements,
                    (SELECT COUNT(*) FROM @FinMap) AS Financials,
                    (SELECT COUNT(*) FROM @BoardMap) AS Boards,
                    (SELECT COUNT(*) FROM @ChecklistMap) AS Checklists,
                    @RiskCount AS RisksIssues
             FROM app.Project AS p WHERE p.ProjectId = @NewId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    EXEC internal.usp_SearchDocument_SyncProject @ProjectId = @NewId;
    EXEC internal.usp_Assignment_SyncProject @ActorUserId = @ActorUserId, @ProjectId = @NewId;

    COMMIT;

    SELECT @NewId AS NewProjectId;
END;
GO
