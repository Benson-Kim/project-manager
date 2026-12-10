-- usp_Governance_ApplyPrince2Presets — add the PRINCE2 role titles, stage phases and board decision
--   statuses to the managed dropdown lists (ADR-0022). App-wide lists, so Admin only
--   (FORBIDDEN_ROW 50003).
-- Non-destructive, and that is the whole point of it: it adds a label only when that list has no
--   option with that label, live or retired. Nothing is renamed, reordered, recoloured or removed,
--   so an Admin who has customised a list, or deliberately retired one of these labels, keeps what
--   they chose however many times this is run. Running it twice adds nothing the second time.
-- Returns one row per list with how many options it gained.
-- Entity app.LookupOption. Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Governance_ApplyPrince2Presets
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole IS NULL OR @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can apply the presets', 1;

    DECLARE @Preset TABLE (ListKey NVARCHAR(64) NOT NULL, Label NVARCHAR(50) NOT NULL,
                           Ord INT NOT NULL, PRIMARY KEY (ListKey, Label));
    INSERT INTO @Preset (ListKey, Label, Ord) VALUES
        (N'project-assignee.title', N'Executive', 1),
        (N'project-assignee.title', N'Senior User', 2),
        (N'project-assignee.title', N'Senior Supplier', 3),
        (N'project-assignee.title', N'Project Manager', 4),
        (N'project-assignee.title', N'Team Manager', 5),
        (N'project-assignee.title', N'Project Assurance', 6),
        (N'project-assignee.title', N'Change Authority', 7),
        (N'project-assignee.title', N'Project Support', 8),

        (N'project.phase', N'Pre-project (SU)', 1),
        (N'project.phase', N'Initiation (IP)', 2),
        (N'project.phase', N'Delivery Stage', 3),
        (N'project.phase', N'Stage Boundary (SB)', 4),
        (N'project.phase', N'Closing (CP)', 5),

        (N'decision.status', N'Proposed', 1),
        (N'decision.status', N'Approved by Board', 2),
        (N'decision.status', N'Approved by Change Authority', 3);

    BEGIN TRAN;

    -- Hold each list while its options are counted and appended, so two Admins running this at the
    -- same time cannot both pick the same next SortOrder.
    DECLARE @Lists TABLE (ListKey NVARCHAR(64) NOT NULL PRIMARY KEY);
    INSERT INTO @Lists (ListKey)
    SELECT l.ListKey
    FROM app.LookupList l WITH (UPDLOCK, HOLDLOCK)
    WHERE l.ListKey IN (SELECT ListKey FROM @Preset);

    DECLARE @New TABLE (ListKey NVARCHAR(64) NOT NULL, Label NVARCHAR(50) NOT NULL,
                        SortOrder INT NOT NULL, PRIMARY KEY (ListKey, Label));
    INSERT INTO @New (ListKey, Label, SortOrder)
    SELECT p.ListKey, p.Label,
           ISNULL((SELECT MAX(o.SortOrder) FROM app.LookupOption o
                   WHERE o.ListKey = p.ListKey AND o.IsDeleted = 0), 0)
           + ROW_NUMBER() OVER (PARTITION BY p.ListKey ORDER BY p.Ord)
    FROM @Preset p
    JOIN @Lists l ON l.ListKey = p.ListKey
    WHERE NOT EXISTS (SELECT 1 FROM app.LookupOption o
                      WHERE o.ListKey = p.ListKey AND o.Label = p.Label);

    INSERT INTO app.LookupOption (ListKey, Label, SortOrder, CreatedBy)
    SELECT n.ListKey, n.Label, n.SortOrder, @ActorUserId
    FROM @New n;

    UPDATE l
    SET UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM app.LookupList l
    WHERE EXISTS (SELECT 1 FROM @New n WHERE n.ListKey = l.ListKey);

    IF EXISTS (SELECT 1 FROM @New)
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
        SELECT @ActorUserId, N'ApplyPrince2Presets', N'app.LookupOption', n.ListKey,
               (SELECT x.Label FROM @New x WHERE x.ListKey = n.ListKey ORDER BY x.SortOrder
                FOR JSON PATH)
        FROM @New n
        GROUP BY n.ListKey;

    COMMIT;

    SELECT p.ListKey,
           Added = (SELECT COUNT(*) FROM @New n WHERE n.ListKey = p.ListKey)
    FROM @Preset p
    GROUP BY p.ListKey
    ORDER BY p.ListKey;
END;
GO
