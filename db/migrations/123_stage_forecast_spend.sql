-- 123_stage_forecast_spend.sql — what a management stage is forecast to spend.
-- A stage has carried a BaselineBudget since migration 117, but nothing beneath a budget envelope
-- named a stage and nothing anywhere said whether a dated amount was something that happened or
-- something still expected. Without both, a stage's cost tolerance can never be read.
-- Two additions, each the smallest that holds the missing fact:
--   * app.FinancialLine gains StageId, beside the KeyDeliverableId migration 094 gave it. A budget
--     line already points at a work package; pointing at a stage is the same shape of link, and a
--     line belongs to one stage at most.
--   * app.FinancialTransaction gains IsForecast. Every row that exists today is money that has
--     already moved, so the column defaults to 0 and the existing rows need no backfill. A second
--     amount column would have made every reader add two figures together, and a second table
--     would have split the dated amounts in two; one flag keeps them in one place.
-- Additive and idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.FinancialLine', N'StageId') IS NULL
    ALTER TABLE app.FinancialLine ADD StageId INT NULL
        CONSTRAINT FK_FinancialLine_ProjectStage REFERENCES app.ProjectStage (StageId);
GO

-- Filtered: only the lines that name a stage are of interest to the roll-up, and most never will.
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = N'IX_FinancialLine_Stage' AND object_id = OBJECT_ID(N'app.FinancialLine'))
    CREATE INDEX IX_FinancialLine_Stage
        ON app.FinancialLine (StageId)
        INCLUDE (FinancialLineId)
        WHERE StageId IS NOT NULL AND IsDeleted = 0;
GO

IF COL_LENGTH(N'app.FinancialTransaction', N'IsForecast') IS NULL
    ALTER TABLE app.FinancialTransaction ADD IsForecast BIT NOT NULL
        CONSTRAINT DF_FinancialTransaction_IsForecast DEFAULT (0);
GO
