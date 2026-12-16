-- usp_LookupList_Set — saves one dropdown list as a whole (ADR-0022), from the "Edit dropdown list"
-- dialog: @OptionsJson lists the options in display order, e.g.
--   [{"id": 12, "label": "High", "color": "red"}, {"id": null, "label": "Blocked"}]
--   * "color" (migration 020) is a palette key — red, orange, yellow, green, blue, purple, gray —
--     or absent/null for none. @TintRows sets whether rows take their value's colour (NULL = keep).
--   * Admins, and Managers of a live project (dbo.ufn_LookupList_CanEdit); anyone else is
--     FORBIDDEN_ROW 50003, since every project shares the lists.
--   * @RowVer is app.LookupList.RowVer as read (dbo.usp_LookupList_GetOptions); a mismatch is
--     CONFLICT 50002, so two editors can't silently overwrite each other.
--   * An id keeps that option; a new label renames it, and records that store the label as text
--     follow in the same transaction (the cascade below). Position sets SortOrder.
--   * A live option missing from the array is retired (soft delete); records keep their value.
--   * A null id adds the label, bringing back a retired option with that label when there is one
--     (records that reference it by id see it again).
--   * Locked options (the labels the code reads) must stay and keep their label.
--   * Labels are trimmed, 1–50 characters (the narrowest bound column) and unique in the list ignoring case.
--   Every rule failure is VALIDATION 50004; an unknown list is NOT_FOUND 50001.
-- Writes one audit row (EntityName app.LookupList, EntityId = ListKey; before/after =
--   {"tintRows": 0|1, "options": [live options]}).
-- Returns the saved list in the shape of dbo.usp_LookupList_GetOptions.
-- Entity app.LookupList / app.LookupOption. Module: lookup-lists (datasheet).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_LookupList_Set
    @ListKey     NVARCHAR(64),
    @OptionsJson NVARCHAR(MAX),
    @RowVer      BIGINT,
    @ActorUserId INT,
    @TintRows    BIT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF NOT EXISTS (SELECT 1 FROM dbo.ufn_LookupList_CanEdit(@ActorRole, @ActorUserId) WHERE CanEdit = 1)
        THROW 50003, N'FORBIDDEN_ROW:Only administrators and project managers can edit dropdown lists', 1;

    IF @OptionsJson IS NULL OR ISJSON(@OptionsJson) <> 1 OR LEFT(LTRIM(@OptionsJson), 1) <> N'['
        THROW 50004, N'VALIDATION:Options must be a JSON array', 1;
    IF EXISTS (SELECT 1 FROM OPENJSON(@OptionsJson) WHERE [type] <> 5)
        THROW 50004, N'VALIDATION:Each option must be an object', 1;

    DECLARE @Raw TABLE (
        Ord   INT           NOT NULL PRIMARY KEY,
        RawId NVARCHAR(100) NULL,
        Label NVARCHAR(400) NULL,
        Color NVARCHAR(40)  NULL
    );
    INSERT INTO @Raw (Ord, RawId, Label, Color)
    SELECT CAST(j.[key] AS INT) + 1, o.id, TRIM(o.label), NULLIF(TRIM(o.color), N'')
    FROM OPENJSON(@OptionsJson) j
    CROSS APPLY OPENJSON(j.[value])
        WITH (id NVARCHAR(100) '$.id', label NVARCHAR(400) '$.label', color NVARCHAR(40) '$.color') o;

    IF EXISTS (SELECT 1 FROM @Raw WHERE RawId IS NOT NULL AND TRY_CAST(RawId AS INT) IS NULL)
        THROW 50004, N'VALIDATION:Each option id must be an integer', 1;

    DECLARE @In TABLE (
        Ord            INT           NOT NULL PRIMARY KEY,
        LookupOptionId INT           NULL,
        Label          NVARCHAR(400) NULL,
        Color          NVARCHAR(40)  NULL
    );
    INSERT INTO @In (Ord, LookupOptionId, Label, Color)
    SELECT Ord, TRY_CAST(RawId AS INT), Label, Color
    FROM @Raw;

    IF EXISTS (SELECT 1 FROM @In WHERE Label IS NULL OR LEN(Label) = 0 OR LEN(Label) > 50)
        THROW 50004, N'VALIDATION:Each option needs a name of up to 50 characters', 1;
    IF EXISTS (SELECT 1 FROM @In WHERE Color IS NOT NULL
               AND Color NOT IN (N'red', N'orange', N'yellow', N'green', N'blue', N'purple', N'gray'))
        THROW 50004, N'VALIDATION:Unknown option colour', 1;
    IF EXISTS (SELECT 1 FROM @In GROUP BY Label HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:Option names must be unique', 1;
    IF EXISTS (SELECT 1 FROM @In WHERE LookupOptionId IS NOT NULL
               GROUP BY LookupOptionId HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:An option appears twice', 1;

    BEGIN TRAN;

    DECLARE @CurrentVer BIGINT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT)
    FROM app.LookupList WITH (UPDLOCK, HOLDLOCK)
    WHERE ListKey = @ListKey;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Dropdown list not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:The list was changed by someone else', 1;

    IF EXISTS (SELECT 1 FROM @In i
               WHERE i.LookupOptionId IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM app.LookupOption o
                                 WHERE o.LookupOptionId = i.LookupOptionId
                                   AND o.ListKey = @ListKey AND o.IsDeleted = 0))
        THROW 50004, N'VALIDATION:An option is not in this list', 1;
    IF EXISTS (SELECT 1 FROM app.LookupOption o
               WHERE o.ListKey = @ListKey AND o.IsDeleted = 0 AND o.IsLocked = 1
                 AND NOT EXISTS (SELECT 1 FROM @In i
                                 WHERE i.LookupOptionId = o.LookupOptionId
                                   AND i.Label = o.Label COLLATE Latin1_General_100_BIN2))
        THROW 50004, N'VALIDATION:Locked options can''t be renamed or removed', 1;

    DECLARE @Renamed TABLE (OldLabel NVARCHAR(50) NOT NULL, NewLabel NVARCHAR(50) NOT NULL);
    INSERT INTO @Renamed (OldLabel, NewLabel)
    SELECT o.Label, i.Label
    FROM @In i
    JOIN app.LookupOption o ON o.LookupOptionId = i.LookupOptionId
    WHERE i.Label <> o.Label COLLATE Latin1_General_100_BIN2;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT l.TintRows AS tintRows,
                JSON_QUERY((SELECT LookupOptionId, Label, SortOrder, IsLocked, Color
                            FROM app.LookupOption WHERE ListKey = @ListKey AND IsDeleted = 0
                            ORDER BY SortOrder
                            FOR JSON PATH)) AS options
         FROM app.LookupList l WHERE l.ListKey = @ListKey
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    -- 1. Retire the live options left out.
    UPDATE o SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
    FROM app.LookupOption o
    WHERE o.ListKey = @ListKey AND o.IsDeleted = 0
      AND NOT EXISTS (SELECT 1 FROM @In i WHERE i.LookupOptionId = o.LookupOptionId);

    -- 2. Rename, reorder and recolour the options kept (one statement, so swapping two labels works).
    UPDATE o SET Label = i.Label, SortOrder = i.Ord, Color = i.Color,
                 UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM app.LookupOption o
    JOIN @In i ON i.LookupOptionId = o.LookupOptionId
    WHERE o.Label <> i.Label COLLATE Latin1_General_100_BIN2 OR o.SortOrder <> i.Ord
       OR ISNULL(o.Color, '') <> ISNULL(i.Color, N'');

    -- 3. New labels: bring back the most recently retired option with that label, else insert.
    UPDATE o SET IsDeleted = 0, DeletedAtUtc = NULL, DeletedBy = NULL,
                 Label = i.Label, SortOrder = i.Ord, Color = i.Color,
                 UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM @In i
    CROSS APPLY (SELECT TOP (1) r.LookupOptionId
                 FROM app.LookupOption r
                 WHERE r.ListKey = @ListKey AND r.IsDeleted = 1 AND r.Label = i.Label
                 ORDER BY r.DeletedAtUtc DESC, r.LookupOptionId DESC) pick
    JOIN app.LookupOption o ON o.LookupOptionId = pick.LookupOptionId
    WHERE i.LookupOptionId IS NULL;

    INSERT INTO app.LookupOption (ListKey, Label, SortOrder, Color, CreatedBy)
    SELECT @ListKey, i.Label, i.Ord, i.Color, @ActorUserId
    FROM @In i
    WHERE i.LookupOptionId IS NULL
      AND NOT EXISTS (SELECT 1 FROM app.LookupOption o
                      WHERE o.ListKey = @ListKey AND o.IsDeleted = 0 AND o.Label = i.Label);

    -- 4. Records that store the label as text follow a rename (soft-deleted ones too, so a
    --    restored record matches the list). One line per text-bound list; every list seeded by
    --    migration 018 is either here or stored by id — src/tests/lookup-lists.test.ts checks this.
    --    'daily-activity.status' is stored by id (DailyActivity.ActivityStatusId): nothing to do.
    IF EXISTS (SELECT 1 FROM @Renamed)
    BEGIN
        DECLARE @Now DATETIME2 = SYSUTCDATETIME();
        IF @ListKey = N'project.status'
            UPDATE t SET [ProjectStatus] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Project t JOIN @Renamed r ON t.[ProjectStatus] = r.OldLabel;
        ELSE IF @ListKey = N'project.priority'
            UPDATE t SET [ProjectPriority] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Project t JOIN @Renamed r ON t.[ProjectPriority] = r.OldLabel;
        ELSE IF @ListKey = N'project.phase'
            UPDATE t SET [ProjectPhase] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Project t JOIN @Renamed r ON t.[ProjectPhase] = r.OldLabel;
        ELSE IF @ListKey = N'project.risk-level'
            UPDATE t SET [RiskLevel] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Project t JOIN @Renamed r ON t.[RiskLevel] = r.OldLabel;
        ELSE IF @ListKey = N'project.po-requisition-status'
            UPDATE t SET [PoRequisitionStatus] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Project t JOIN @Renamed r ON t.[PoRequisitionStatus] = r.OldLabel;
        ELSE IF @ListKey = N'project.requisition-status'
            UPDATE t SET [RequisitionStatus] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Project t JOIN @Renamed r ON t.[RequisitionStatus] = r.OldLabel;
        -- The objectives a project is aligned to are rows rather than a column, so a rename
        -- reaches them here; the link table carries no audit columns of its own. Two options
        -- cannot end up sharing a label, so this never collides with the primary key.
        ELSE IF @ListKey = N'project.objective-alignment'
            UPDATE t SET [Label] = r.NewLabel
            FROM app.ProjectObjectiveAlignment t JOIN @Renamed r ON t.[Label] = r.OldLabel;
        ELSE IF @ListKey = N'stakeholder.communication-preference'
            UPDATE t SET [CommunicationPreference] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Stakeholder t JOIN @Renamed r ON t.[CommunicationPreference] = r.OldLabel;
        ELSE IF @ListKey = N'stakeholder.engagement-level'
            UPDATE t SET [EngagementLevel] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Stakeholder t JOIN @Renamed r ON t.[EngagementLevel] = r.OldLabel;
        ELSE IF @ListKey = N'stakeholder.communication-purpose'
            UPDATE t SET [CommunicationPurpose] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Stakeholder t JOIN @Renamed r ON t.[CommunicationPurpose] = r.OldLabel;
        ELSE IF @ListKey = N'stakeholder.communication-frequency'
            UPDATE t SET [CommunicationFrequency] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Stakeholder t JOIN @Renamed r ON t.[CommunicationFrequency] = r.OldLabel;
        ELSE IF @ListKey = N'supplier.rating'
            UPDATE t SET [Rating] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Supplier t JOIN @Renamed r ON t.[Rating] = r.OldLabel;
        ELSE IF @ListKey = N'key-deliverable.status'
        BEGIN
            UPDATE t SET [Status] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.KeyDeliverable t JOIN @Renamed r ON t.[Status] = r.OldLabel;
            UPDATE t SET MappedDeliverableStatus = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.BoardColumn t JOIN @Renamed r ON t.MappedDeliverableStatus = r.OldLabel;
        END
        ELSE IF @ListKey = N'key-deliverable.priority'
            UPDATE t SET [Priority] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.KeyDeliverable t JOIN @Renamed r ON t.[Priority] = r.OldLabel;
        ELSE IF @ListKey = N'question-answer.category'
            UPDATE t SET [Category] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.QuestionAnswer t JOIN @Renamed r ON t.[Category] = r.OldLabel;
        ELSE IF @ListKey = N'question-answer.priority'
            UPDATE t SET [Priority] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.QuestionAnswer t JOIN @Renamed r ON t.[Priority] = r.OldLabel;
        ELSE IF @ListKey = N'assumption-constraint.type'
            UPDATE t SET [Type] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.AssumptionConstraint t JOIN @Renamed r ON t.[Type] = r.OldLabel;
        ELSE IF @ListKey = N'assumption-constraint.impact'
            UPDATE t SET [Impact] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.AssumptionConstraint t JOIN @Renamed r ON t.[Impact] = r.OldLabel;
        -- Yes and No are locked, so a rename here can only reach an option an Admin added; the
        -- derived [IsValidated] still answers to Yes and so needs no update.
        ELSE IF @ListKey = N'assumption-constraint.validated'
            UPDATE t SET [Validated] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.AssumptionConstraint t JOIN @Renamed r ON t.[Validated] = r.OldLabel;
        ELSE IF @ListKey = N'daily-activity.contact-method'
            UPDATE t SET [ContactMethod] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.DailyActivity t JOIN @Renamed r ON t.[ContactMethod] = r.OldLabel;
        ELSE IF @ListKey = N'daily-activity.task-type'
            UPDATE t SET [TaskType] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.DailyActivity t JOIN @Renamed r ON t.[TaskType] = r.OldLabel;
        ELSE IF @ListKey = N'todo-item.status'
            UPDATE t SET [Status] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.TodoItem t JOIN @Renamed r ON t.[Status] = r.OldLabel;
        ELSE IF @ListKey = N'todo-item.priority'
            UPDATE t SET [Priority] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.TodoItem t JOIN @Renamed r ON t.[Priority] = r.OldLabel;
        ELSE IF @ListKey = N'todo-item.type'
            UPDATE t SET [TodoType] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.TodoItem t JOIN @Renamed r ON t.[TodoType] = r.OldLabel;
        ELSE IF @ListKey = N'project-assignee.title'
            UPDATE t SET [Role] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.ProjectAssignee t JOIN @Renamed r ON t.[Role] = r.OldLabel;
        ELSE IF @ListKey = N'parking-lot-item.status'
            UPDATE t SET [Status] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.ParkingLotItem t JOIN @Renamed r ON t.[Status] = r.OldLabel;
        ELSE IF @ListKey = N'risk-issue.category'
            UPDATE t SET [Category] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.RiskIssue t JOIN @Renamed r ON t.[Category] = r.OldLabel;
        ELSE IF @ListKey = N'risk-issue.status'
            UPDATE t SET [Status] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.RiskIssue t JOIN @Renamed r ON t.[Status] = r.OldLabel;
        ELSE IF @ListKey = N'risk-issue.priority'
            UPDATE t SET [Priority] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.RiskIssue t JOIN @Renamed r ON t.[Priority] = r.OldLabel;
        ELSE IF @ListKey = N'risk-issue.impact'
            UPDATE t SET [Impact] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.RiskIssue t JOIN @Renamed r ON t.[Impact] = r.OldLabel;
        ELSE IF @ListKey = N'risk-issue.probability'
            UPDATE t SET [Probability] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.RiskIssue t JOIN @Renamed r ON t.[Probability] = r.OldLabel;
        ELSE IF @ListKey = N'risk-issue.issue-type'
            UPDATE t SET [IssueType] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.RiskIssue t JOIN @Renamed r ON t.[IssueType] = r.OldLabel;
        ELSE IF @ListKey = N'risk-issue.severity'
            UPDATE t SET [Severity] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.RiskIssue t JOIN @Renamed r ON t.[Severity] = r.OldLabel;
        ELSE IF @ListKey = N'decision.status'
            UPDATE t SET [Status] = r.NewLabel, UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
            FROM app.Decision t JOIN @Renamed r ON t.[Status] = r.OldLabel;
        ELSE IF @ListKey = N'decision.impacted-area'
            UPDATE t SET [Label] = r.NewLabel
            FROM app.DecisionImpactedArea t JOIN @Renamed r ON t.[Label] = r.OldLabel;
    END;

    -- 5. Move the list's RowVer so a stale editor gets CONFLICT (and set row colouring).
    UPDATE app.LookupList SET TintRows = ISNULL(@TintRows, TintRows),
                              UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE ListKey = @ListKey
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:The list was changed by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.LookupList', @ListKey, @Before,
            (SELECT l.TintRows AS tintRows,
                    JSON_QUERY((SELECT LookupOptionId, Label, SortOrder, IsLocked, Color
                                FROM app.LookupOption WHERE ListKey = @ListKey AND IsDeleted = 0
                                ORDER BY SortOrder
                                FOR JSON PATH)) AS options
             FROM app.LookupList l WHERE l.ListKey = @ListKey
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    DECLARE @Keys NVARCHAR(MAX) = N'["' + STRING_ESCAPE(@ListKey, 'json') + N'"]';
    EXEC dbo.usp_LookupList_GetOptions @ActorUserId = @ActorUserId, @ListKeys = @Keys;
END;
GO
