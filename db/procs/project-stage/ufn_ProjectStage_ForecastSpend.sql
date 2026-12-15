-- ufn_ProjectStage_ForecastSpend — what a stage's own budget lines say it will have cost at
-- completion: the invoices already spent together with those still expected. One row, always.
-- Only TransactionKind 'actual' counts: a purchase order ('committed') is drawn down by the
--   invoices raised against it, so counting both would count the same money twice.
-- ForecastSpend is NULL, never 0, when the stage has no live budget lines carrying either, so a
--   reader can tell a stage forecast to spend nothing from one nobody has costed.
-- An inline table-valued function so dbo.usp_ProjectStage_List (the stages view) and
--   dbo.usp_Escalation_ListStageReadings (the stage tolerance escalation) read one figure.
-- Reads only tables. Procs only; the application never calls it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_ProjectStage_ForecastSpend
(
    @StageId INT
)
RETURNS TABLE
AS
RETURN
    SELECT SUM(t.Amount) AS ForecastSpend
    FROM app.FinancialTransaction AS t
    JOIN app.FinancialLine AS fl ON fl.FinancialLineId = t.FinancialLineId
    WHERE fl.StageId = @StageId
      AND fl.IsDeleted = 0
      AND t.IsDeleted = 0
      AND t.TransactionKind = 'actual';
GO
