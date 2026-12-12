-- 126_governance_report_work_packages.sql — a governance report covers any number of work packages.
--   app.GovernanceReportWorkPackage: the work packages (top-level WBS items, app.KeyDeliverable)
--     one report is scoped to, none or many, in the order the author picked them. A checkpoint or
--     highlight report's first draft lists only these, where the author picked any (ADR-0085 §2.4).
--   app.GovernanceReport.WorkPackageDeliverableId, which held at most one, is copied across and
--     dropped, so there is one place a report's work packages are kept.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.GovernanceReportWorkPackage', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReportWorkPackage (
        ReportId          INT NOT NULL
            CONSTRAINT FK_GovernanceReportWorkPackage_Report
            REFERENCES app.GovernanceReport (ReportId),
        KeyDeliverableId  INT NOT NULL
            CONSTRAINT FK_GovernanceReportWorkPackage_Deliverable
            REFERENCES app.KeyDeliverable (KeyDeliverableId),
        SortOrder         INT NOT NULL
            CONSTRAINT DF_GovernanceReportWorkPackage_SortOrder DEFAULT 0,
        CONSTRAINT PK_GovernanceReportWorkPackage PRIMARY KEY (ReportId, KeyDeliverableId)
    );
    CREATE INDEX IX_GovernanceReportWorkPackage_Deliverable
        ON app.GovernanceReportWorkPackage (KeyDeliverableId);
END;
GO

-- The one work package a report could name until now becomes its first, and only, linked one.
IF COL_LENGTH(N'app.GovernanceReport', N'WorkPackageDeliverableId') IS NOT NULL
    EXEC sp_executesql N'
        INSERT INTO app.GovernanceReportWorkPackage (ReportId, KeyDeliverableId, SortOrder)
        SELECT g.ReportId, g.WorkPackageDeliverableId, 0
        FROM app.GovernanceReport AS g
        WHERE g.WorkPackageDeliverableId IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM app.GovernanceReportWorkPackage AS w
                          WHERE w.ReportId = g.ReportId
                            AND w.KeyDeliverableId = g.WorkPackageDeliverableId);';
GO

IF EXISTS (SELECT 1 FROM sys.foreign_keys
           WHERE name = N'FK_GovernanceReport_Deliverable'
             AND parent_object_id = OBJECT_ID(N'app.GovernanceReport'))
    ALTER TABLE app.GovernanceReport DROP CONSTRAINT FK_GovernanceReport_Deliverable;
GO

IF COL_LENGTH(N'app.GovernanceReport', N'WorkPackageDeliverableId') IS NOT NULL
    ALTER TABLE app.GovernanceReport DROP COLUMN WorkPackageDeliverableId;
GO
