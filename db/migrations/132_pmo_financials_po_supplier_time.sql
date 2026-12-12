-- 132_pmo_financials_po_supplier_time.sql — purchase orders, suppliers on money, and costed time:
--   1. app.FinancialLine.SupplierId: the supplier a budget line pays (FK app.Supplier). The free-text
--      Supplier column stays for lines written before it.
--   2. app.FinancialTransaction gains:
--        TransactionKind 'committed' (a purchase order) or 'actual' (an invoice), default 'actual', so
--          every existing row keeps meaning what it meant;
--        CommitmentId: the purchase order an invoice draws down (self FK). Only an 'actual' row may
--          carry one (table-level CHECK); the procs check that it is a live 'committed' row of the
--          same financial, under an update lock on the financial;
--        PurchaseOrderRef and SupplierId (FK app.Supplier).
--      A purchase order is a positive amount (table-level CHECK); a credit note stays an 'actual'.
--   3. app.DailyActivity: TimeSpent becomes hours with two decimals (DECIMAL(7,2), 0 or more), and an
--      activity can name the WBS item, board card or budget line it was spent on (each checked to be
--      in the activity's project by the procs), whether the time is billable and the hourly rate it
--      was costed at when entered.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. Budget line supplier
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.FinancialLine', N'SupplierId') IS NULL
    ALTER TABLE app.FinancialLine ADD SupplierId INT NULL
        CONSTRAINT FK_FinancialLine_Supplier REFERENCES app.Supplier (SupplierId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FinancialLine_Supplier'
                 AND object_id = OBJECT_ID(N'app.FinancialLine'))
    CREATE INDEX IX_FinancialLine_Supplier ON app.FinancialLine (SupplierId)
        WHERE SupplierId IS NOT NULL;
GO

-- ---------------------------------------------------------------------------
-- 2. Purchase orders and invoices
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.FinancialTransaction', N'TransactionKind') IS NULL
    ALTER TABLE app.FinancialTransaction ADD TransactionKind VARCHAR(10) NOT NULL
        CONSTRAINT DF_FinancialTransaction_TransactionKind DEFAULT 'actual';
GO
IF COL_LENGTH(N'app.FinancialTransaction', N'CommitmentId') IS NULL
    ALTER TABLE app.FinancialTransaction ADD CommitmentId INT NULL
        CONSTRAINT FK_FinancialTransaction_Commitment REFERENCES app.FinancialTransaction (FinancialTransactionId);
GO
IF COL_LENGTH(N'app.FinancialTransaction', N'PurchaseOrderRef') IS NULL
    ALTER TABLE app.FinancialTransaction ADD PurchaseOrderRef NVARCHAR(100) NULL;
GO
IF COL_LENGTH(N'app.FinancialTransaction', N'SupplierId') IS NULL
    ALTER TABLE app.FinancialTransaction ADD SupplierId INT NULL
        CONSTRAINT FK_FinancialTransaction_Supplier REFERENCES app.Supplier (SupplierId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_FinancialTransaction_Kind'
                 AND parent_object_id = OBJECT_ID(N'app.FinancialTransaction'))
    ALTER TABLE app.FinancialTransaction ADD CONSTRAINT CK_FinancialTransaction_Kind
        CHECK (TransactionKind IN ('committed', 'actual'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_FinancialTransaction_Commitment'
                 AND parent_object_id = OBJECT_ID(N'app.FinancialTransaction'))
    ALTER TABLE app.FinancialTransaction ADD CONSTRAINT CK_FinancialTransaction_Commitment
        CHECK (CommitmentId IS NULL
               OR (TransactionKind = 'actual' AND CommitmentId <> FinancialTransactionId));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_FinancialTransaction_CommittedPositive'
                 AND parent_object_id = OBJECT_ID(N'app.FinancialTransaction'))
    ALTER TABLE app.FinancialTransaction ADD CONSTRAINT CK_FinancialTransaction_CommittedPositive
        CHECK (TransactionKind = 'actual' OR Amount > 0);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FinancialTransaction_Commitment'
                 AND object_id = OBJECT_ID(N'app.FinancialTransaction'))
    CREATE INDEX IX_FinancialTransaction_Commitment ON app.FinancialTransaction (CommitmentId, IsDeleted)
        INCLUDE (Amount, TaxRate)
        WHERE CommitmentId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FinancialTransaction_Supplier'
                 AND object_id = OBJECT_ID(N'app.FinancialTransaction'))
    CREATE INDEX IX_FinancialTransaction_Supplier ON app.FinancialTransaction (SupplierId)
        WHERE SupplierId IS NOT NULL;
GO

-- ---------------------------------------------------------------------------
-- 3. Costed time on daily activities
-- ---------------------------------------------------------------------------
-- Widen TimeSpent from whole hours to hours with two decimals. Whatever depends on the column (a
-- default, a column CHECK or its statistics) is dropped first; the CHECK below is the only rule kept.
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'app.DailyActivity') AND name = N'TimeSpent'
             AND system_type_id = TYPE_ID(N'int'))
BEGIN
    DECLARE @Column INT = COLUMNPROPERTY(OBJECT_ID(N'app.DailyActivity'), N'TimeSpent', 'ColumnId');
    DECLARE @Drop NVARCHAR(MAX) = N'';

    SELECT @Drop += N'ALTER TABLE app.DailyActivity DROP CONSTRAINT ' + QUOTENAME(d.name) + N';'
    FROM sys.default_constraints AS d
    WHERE d.parent_object_id = OBJECT_ID(N'app.DailyActivity') AND d.parent_column_id = @Column;

    SELECT @Drop += N'ALTER TABLE app.DailyActivity DROP CONSTRAINT ' + QUOTENAME(c.name) + N';'
    FROM sys.check_constraints AS c
    WHERE c.parent_object_id = OBJECT_ID(N'app.DailyActivity') AND c.parent_column_id = @Column;

    SELECT @Drop += N'DROP STATISTICS app.DailyActivity.' + QUOTENAME(s.name) + N';'
    FROM sys.stats AS s
    JOIN sys.stats_columns AS sc ON sc.object_id = s.object_id AND sc.stats_id = s.stats_id
    WHERE s.object_id = OBJECT_ID(N'app.DailyActivity') AND sc.column_id = @Column
      AND NOT EXISTS (SELECT 1 FROM sys.indexes AS i
                      WHERE i.object_id = s.object_id AND i.index_id = s.stats_id);

    IF @Drop <> N''
        EXEC sys.sp_executesql @Drop;

    ALTER TABLE app.DailyActivity ALTER COLUMN TimeSpent DECIMAL(7, 2) NULL;
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_DailyActivity_TimeSpent'
                 AND parent_object_id = OBJECT_ID(N'app.DailyActivity'))
    ALTER TABLE app.DailyActivity ADD CONSTRAINT CK_DailyActivity_TimeSpent
        CHECK (TimeSpent IS NULL OR TimeSpent >= 0);
GO

IF COL_LENGTH(N'app.DailyActivity', N'KeyDeliverableId') IS NULL
    ALTER TABLE app.DailyActivity ADD KeyDeliverableId INT NULL
        CONSTRAINT FK_DailyActivity_KeyDeliverable REFERENCES app.KeyDeliverable (KeyDeliverableId);
GO
IF COL_LENGTH(N'app.DailyActivity', N'BoardCardId') IS NULL
    ALTER TABLE app.DailyActivity ADD BoardCardId INT NULL
        CONSTRAINT FK_DailyActivity_BoardCard REFERENCES app.BoardCard (BoardCardId);
GO
IF COL_LENGTH(N'app.DailyActivity', N'FinancialLineId') IS NULL
    ALTER TABLE app.DailyActivity ADD FinancialLineId INT NULL
        CONSTRAINT FK_DailyActivity_FinancialLine REFERENCES app.FinancialLine (FinancialLineId);
GO
IF COL_LENGTH(N'app.DailyActivity', N'IsBillable') IS NULL
    ALTER TABLE app.DailyActivity ADD IsBillable BIT NOT NULL
        CONSTRAINT DF_DailyActivity_IsBillable DEFAULT 0;
GO
IF COL_LENGTH(N'app.DailyActivity', N'HourlyRateSnapshot') IS NULL
    ALTER TABLE app.DailyActivity ADD HourlyRateSnapshot DECIMAL(12, 2) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_DailyActivity_HourlyRateSnapshot'
                 AND parent_object_id = OBJECT_ID(N'app.DailyActivity'))
    ALTER TABLE app.DailyActivity ADD CONSTRAINT CK_DailyActivity_HourlyRateSnapshot
        CHECK (HourlyRateSnapshot IS NULL OR HourlyRateSnapshot >= 0);
GO
-- A link names a record of the activity's own project, so a project-less activity has none.
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_DailyActivity_LinksNeedProject'
                 AND parent_object_id = OBJECT_ID(N'app.DailyActivity'))
    ALTER TABLE app.DailyActivity ADD CONSTRAINT CK_DailyActivity_LinksNeedProject
        CHECK (ProjectId IS NOT NULL
               OR (KeyDeliverableId IS NULL AND BoardCardId IS NULL AND FinancialLineId IS NULL));
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DailyActivity_KeyDeliverable'
                 AND object_id = OBJECT_ID(N'app.DailyActivity'))
    CREATE INDEX IX_DailyActivity_KeyDeliverable ON app.DailyActivity (KeyDeliverableId, IsDeleted)
        INCLUDE (TimeSpent, IsBillable, HourlyRateSnapshot)
        WHERE KeyDeliverableId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DailyActivity_BoardCard'
                 AND object_id = OBJECT_ID(N'app.DailyActivity'))
    CREATE INDEX IX_DailyActivity_BoardCard ON app.DailyActivity (BoardCardId)
        WHERE BoardCardId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DailyActivity_FinancialLine'
                 AND object_id = OBJECT_ID(N'app.DailyActivity'))
    CREATE INDEX IX_DailyActivity_FinancialLine ON app.DailyActivity (FinancialLineId)
        WHERE FinancialLineId IS NOT NULL;
GO
