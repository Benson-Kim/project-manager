-- usp_ProjectBaseline_Capture — freeze the project's plan as it stands under a name (migration 131).
-- One app.ProjectBaseline row with the authorised financial budget (the sum of the live
-- app.Financial budgets; NULL when they are in more than one currency, which cannot be summed), and
-- one app.KeyDeliverableBaseline row for every live deliverable: its dates, milestone flag, progress
-- (dbo.ufn_KeyDeliverable_Progress, rounded to two decimals) and, for an item without sub-items, its
-- planned hours and budget. A summary's effort and budget are left NULL, so a sum over the rows
-- counts each amount once. Every deliverable is frozen, whatever the actor may see: the baseline is
-- the project's, and usp_ProjectBaseline_GetById filters what each reader gets back.
-- Transactional under the project lock, so the snapshot is one consistent plan; audited (Action
-- 'Capture') with the name, the item count and the budget. A project keeps at most @MaxBaselines
-- live baselines (VALIDATION). The name is 1 to 200 characters once trimmed (VALIDATION).
-- Row-level access: Manager + key-deliverables:create on the project (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass); NOT_FOUND when the project is gone.
-- Returns the new baseline as usp_ProjectBaseline_List returns one.
-- Entity app.ProjectBaseline. Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBaseline_Capture
    @ProjectId   INT,
    @Name        NVARCHAR(200),
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @MaxBaselines INT = 100;

    SET @Name = NULLIF(LTRIM(RTRIM(@Name)), N'');
    IF @Name IS NULL
        THROW 50004, N'VALIDATION:A baseline needs a name', 1;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:create', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF (SELECT COUNT(*) FROM app.ProjectBaseline WHERE ProjectId = @ProjectId AND IsDeleted = 0)
       >= @MaxBaselines
        THROW 50004, N'VALIDATION:A project keeps at most 100 baselines. Delete one first.', 1;

    DECLARE @Budget DECIMAL(18, 2) = NULL;
    IF (SELECT COUNT(DISTINCT CurrencyCode) FROM app.Financial
        WHERE ProjectId = @ProjectId AND IsDeleted = 0) <= 1
        SELECT @Budget = SUM(CAST(Budget AS DECIMAL(18, 2)))
        FROM app.Financial
        WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    INSERT INTO app.ProjectBaseline (ProjectId, Name, CapturedBy, AuthorisedFinancialBudget)
    VALUES (@ProjectId, @Name, @ActorUserId, @Budget);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO app.KeyDeliverableBaseline
        (ProjectBaselineId, KeyDeliverableId, PlannedStart, PlannedEnd, PlannedHours, PlannedBudget,
         IsMilestone, IsSummary, PercentComplete)
    SELECT @Id, kd.KeyDeliverableId, kd.StartDate, kd.[Deadline],
           CASE WHEN p.IsSummary = 1 THEN NULL ELSE kd.PlannedHours END,
           CASE WHEN p.IsSummary = 1 THEN NULL ELSE kd.Budget END,
           kd.[IsMilestone], p.IsSummary,
           CAST(ROUND(p.Progress, 2) AS DECIMAL(5, 2))
    FROM app.KeyDeliverable AS kd
    JOIN dbo.ufn_KeyDeliverable_Progress(@ProjectId) AS p ON p.KeyDeliverableId = kd.KeyDeliverableId
    WHERE kd.ProjectId = @ProjectId AND kd.IsDeleted = 0;

    DECLARE @Items INT = @@ROWCOUNT;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, N'Capture', N'app.ProjectBaseline', CAST(@Id AS NVARCHAR(64)), @ProjectId,
            LEFT(@Name, 255),
            (SELECT @Id AS ProjectBaselineId, @Name AS Name, @Items AS ItemCount,
                    @Budget AS AuthorisedFinancialBudget
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    DECLARE @CanReadFinancials BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financials')), 0);

    SELECT b.ProjectBaselineId,
           b.ProjectId,
           b.Name,
           b.CapturedAtUtc,
           b.CapturedBy,
           NULLIF(LTRIM(RTRIM(u.DisplayName)), N'') AS CapturedByName,
           CASE WHEN @CanReadFinancials = 1 THEN b.AuthorisedFinancialBudget END AS AuthorisedFinancialBudget,
           @Items AS ItemCount,
           CAST(b.RowVer AS BIGINT) AS RowVer
    FROM app.ProjectBaseline AS b
    LEFT JOIN auth.[User] AS u ON u.UserId = b.CapturedBy
    WHERE b.ProjectBaselineId = @Id;
END;
GO
