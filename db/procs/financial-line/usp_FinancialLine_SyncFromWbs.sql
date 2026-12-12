-- usp_FinancialLine_SyncFromWbs - bring a financial's WBS-linked budget lines back in line with the
-- WBS: each live line that came from a WBS item (KeyDeliverableId) gets that item's rolled-up budget
-- as its total, read as the actor may read it (dbo.ufn_Financial_WbsBudget). Run only on request:
-- nothing changes a line behind its owner's back.
--   * A line whose typed amounts already add up to the WBS budget is left alone (Unchanged).
--   * A line with typed amounts keeps its phasing: each year is scaled by WBS / current total and
--     rounded to the cent, and the rounding remainder goes to its largest year (the latest of equals),
--     so the years add up to the WBS budget exactly.
--   * A line with no typed amount gets the whole budget in the fiscal year of the item's deadline
--     (else its start date, else the first year), held inside the horizon, as the import places it.
--   * Skipped: recurrent lines (their escalated years are not typed amounts), and lines whose item is
--     gone, hidden from the actor or has no budget.
-- Access: Manager with 'financials:update' on the financial's project (usp_Financial_AssertAccess).
-- Validation (50004): a WBS budget must fit a line amount (999,999,999.99). Everything is read and
-- written under an update lock on the financial row, the lock every line write takes.
-- Audited in-transaction (one Update row per changed line, before and after); returns one row:
-- Updated, Unchanged, Skipped.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FinancialLine_SyncFromWbs
    @FinancialId INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Financial_AssertAccess
         @FinancialId = @FinancialId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'financials:update';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @First SMALLINT, @Horizon TINYINT, @StartMonth TINYINT, @ProjectId INT;
    SELECT @First = FirstFiscalYear, @Horizon = HorizonYears,
           @StartMonth = FiscalYearStartMonth, @ProjectId = ProjectId
    FROM app.Financial WITH (UPDLOCK, HOLDLOCK)
    WHERE FinancialId = @FinancialId AND IsDeleted = 0;
    IF @First IS NULL
        THROW 50001, N'NOT_FOUND:Financial not found', 1;

    DECLARE @Linked TABLE (
        FinancialLineId INT PRIMARY KEY,
        [Description]   NVARCHAR(255) NOT NULL,
        WbsBudget       DECIMAL(19,2) NULL,
        CurrentTotal    DECIMAL(19,2) NOT NULL,
        FiscalYear      SMALLINT NOT NULL,
        Eligible        BIT NOT NULL);

    INSERT INTO @Linked (FinancialLineId, [Description], WbsBudget, CurrentTotal, FiscalYear, Eligible)
    SELECT l.FinancialLineId,
           l.[Description],
           w.WbsBudget,
           ISNULL((SELECT SUM(a.Amount) FROM app.FinancialLineAmount AS a
                   WHERE a.FinancialLineId = l.FinancialLineId), 0),
           CASE WHEN fy.Y IS NULL OR fy.Y < @First THEN @First
                WHEN fy.Y > @First + @Horizon - 1 THEN @First + @Horizon - 1
                ELSE fy.Y END,
           CASE WHEN l.IsRecurrent = 0 AND k.KeyDeliverableId IS NOT NULL AND w.WbsBudget IS NOT NULL
                THEN 1 ELSE 0 END
    FROM app.FinancialLine AS l
    LEFT JOIN app.KeyDeliverable AS k
      ON k.KeyDeliverableId = l.KeyDeliverableId AND k.ProjectId = @ProjectId AND k.IsDeleted = 0
    LEFT JOIN dbo.ufn_Financial_WbsBudget(@ActorRole, @ActorUserId, @ProjectId) AS w
      ON w.KeyDeliverableId = k.KeyDeliverableId
    OUTER APPLY (SELECT COALESCE(k.Deadline, k.StartDate) AS D) AS d
    OUTER APPLY (SELECT YEAR(d.D) - CASE WHEN MONTH(d.D) >= @StartMonth THEN 0 ELSE 1 END AS Y) AS fy
    WHERE l.FinancialId = @FinancialId AND l.IsDeleted = 0 AND l.KeyDeliverableId IS NOT NULL;

    IF EXISTS (SELECT 1 FROM @Linked WHERE Eligible = 1 AND WbsBudget > 999999999.99)
        THROW 50004, N'VALIDATION:A WBS budget is too large for a budget line', 1;

    DECLARE @Changed TABLE (
        FinancialLineId INT PRIMARY KEY,
        [Description]   NVARCHAR(255) NOT NULL,
        WbsBudget       DECIMAL(19,2) NOT NULL,
        CurrentTotal    DECIMAL(19,2) NOT NULL,
        FiscalYear      SMALLINT NOT NULL,
        BeforeJson      NVARCHAR(MAX) NULL);

    INSERT INTO @Changed (FinancialLineId, [Description], WbsBudget, CurrentTotal, FiscalYear, BeforeJson)
    SELECT x.FinancialLineId, x.[Description], x.WbsBudget, x.CurrentTotal, x.FiscalYear,
           (SELECT * FROM dbo.ufn_FinancialLine_Row(x.FinancialLineId) FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @Linked AS x
    WHERE x.Eligible = 1 AND x.CurrentTotal <> x.WbsBudget;

    DECLARE @NewAmounts TABLE (
        FinancialLineId INT NOT NULL,
        FiscalYear      SMALLINT NOT NULL,
        Amount          DECIMAL(19,2) NOT NULL,
        IsLargest       BIT NOT NULL,
        PRIMARY KEY (FinancialLineId, FiscalYear));

    INSERT INTO @NewAmounts (FinancialLineId, FiscalYear, Amount, IsLargest)
    SELECT a.FinancialLineId, a.FiscalYear,
           CAST(ROUND(a.Amount * c.WbsBudget / c.CurrentTotal, 2) AS DECIMAL(19,2)),
           CASE WHEN ROW_NUMBER() OVER (PARTITION BY a.FinancialLineId
                                        ORDER BY a.Amount DESC, a.FiscalYear DESC) = 1
                THEN 1 ELSE 0 END
    FROM app.FinancialLineAmount AS a
    JOIN @Changed AS c ON c.FinancialLineId = a.FinancialLineId
    WHERE c.CurrentTotal > 0;

    UPDATE n SET Amount = n.Amount + (c.WbsBudget - s.Total)
    FROM @NewAmounts AS n
    JOIN @Changed AS c ON c.FinancialLineId = n.FinancialLineId
    CROSS APPLY (SELECT SUM(o.Amount) AS Total FROM @NewAmounts AS o
                 WHERE o.FinancialLineId = n.FinancialLineId) AS s
    WHERE n.IsLargest = 1;

    INSERT INTO @NewAmounts (FinancialLineId, FiscalYear, Amount, IsLargest)
    SELECT c.FinancialLineId, c.FiscalYear, c.WbsBudget, 1
    FROM @Changed AS c
    WHERE c.CurrentTotal = 0;

    DELETE a
    FROM app.FinancialLineAmount AS a
    JOIN @Changed AS c ON c.FinancialLineId = a.FinancialLineId;

    INSERT INTO app.FinancialLineAmount (FinancialLineId, FiscalYear, Amount)
    SELECT FinancialLineId, FiscalYear, Amount FROM @NewAmounts;

    UPDATE l SET UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM app.FinancialLine AS l
    JOIN @Changed AS c ON c.FinancialLineId = l.FinancialLineId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, N'Update', N'app.FinancialLine', CAST(c.FinancialLineId AS NVARCHAR(64)),
           @ProjectId, NULLIF(LEFT(c.[Description], 255), N''), c.BeforeJson,
           (SELECT * FROM dbo.ufn_FinancialLine_Row(c.FinancialLineId) FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @Changed AS c;

    COMMIT;

    SELECT (SELECT COUNT(*) FROM @Changed) AS Updated,
           (SELECT COUNT(*) FROM @Linked WHERE Eligible = 1) - (SELECT COUNT(*) FROM @Changed) AS Unchanged,
           (SELECT COUNT(*) FROM @Linked WHERE Eligible = 0) AS Skipped;
END;
GO
