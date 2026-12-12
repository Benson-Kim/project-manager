-- 118_prince2_issue_control.sql — formal issue control on the risks & issues register.
--   app.RiskIssue gains the fields PRINCE2 issue handling needs, all additive and all nullable
--   except FormalReportRequired, which defaults to 0, so every existing record keeps reading and
--   saving exactly as it did: a project that never opts in sees none of them.
--   [IssueType] is bound to the managed list 'risk-issue.issue-type' and [Severity] to
--   'risk-issue.severity', both stored as text like every other list-bound value in this schema
--   (ADR-0022). No label is locked: no code reads one by name, so an Admin may rename or retire
--   any of them.
--   [AffectedDeliverableId] and [DecisionId] point at rows of the same project; the foreign keys
--   below hold the reference itself, and usp_RiskIssue_{Create,Update,LinkDecision} check the
--   target's project and IsDeleted = 0 under the project lock before writing either id, so a
--   forged payload cannot link a record to another project's work.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.RiskIssue', N'IssueType') IS NULL
    ALTER TABLE app.RiskIssue ADD IssueType NVARCHAR(50) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'RaisedBy') IS NULL
    ALTER TABLE app.RiskIssue ADD RaisedBy NVARCHAR(255) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'ReportAuthor') IS NULL
    ALTER TABLE app.RiskIssue ADD ReportAuthor NVARCHAR(255) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'Severity') IS NULL
    ALTER TABLE app.RiskIssue ADD Severity NVARCHAR(50) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'ImpactAnalysis') IS NULL
    ALTER TABLE app.RiskIssue ADD ImpactAnalysis NVARCHAR(MAX) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'Recommendation') IS NULL
    ALTER TABLE app.RiskIssue ADD Recommendation NVARCHAR(MAX) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'AffectedDeliverableId') IS NULL
    ALTER TABLE app.RiskIssue ADD AffectedDeliverableId INT NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'DecisionId') IS NULL
    ALTER TABLE app.RiskIssue ADD DecisionId INT NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'DecisionSummary') IS NULL
    ALTER TABLE app.RiskIssue ADD DecisionSummary NVARCHAR(MAX) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'DecisionDate') IS NULL
    ALTER TABLE app.RiskIssue ADD DecisionDate DATE NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'ApprovedBy') IS NULL
    ALTER TABLE app.RiskIssue ADD ApprovedBy NVARCHAR(255) NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'ClosureDate') IS NULL
    ALTER TABLE app.RiskIssue ADD ClosureDate DATE NULL;
GO
IF COL_LENGTH(N'app.RiskIssue', N'FormalReportRequired') IS NULL
    ALTER TABLE app.RiskIssue ADD FormalReportRequired BIT NOT NULL
        CONSTRAINT DF_RiskIssue_FormalReportRequired DEFAULT (0);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_RiskIssue_AffectedDeliverable')
    ALTER TABLE app.RiskIssue ADD CONSTRAINT FK_RiskIssue_AffectedDeliverable
        FOREIGN KEY (AffectedDeliverableId) REFERENCES app.KeyDeliverable (KeyDeliverableId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_RiskIssue_Decision')
    ALTER TABLE app.RiskIssue ADD CONSTRAINT FK_RiskIssue_Decision
        FOREIGN KEY (DecisionId) REFERENCES app.Decision (DecisionId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RiskIssue_Decision'
                 AND object_id = OBJECT_ID(N'app.RiskIssue'))
    CREATE INDEX IX_RiskIssue_Decision ON app.RiskIssue (DecisionId, IsDeleted)
        WHERE DecisionId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RiskIssue_AffectedDeliverable'
                 AND object_id = OBJECT_ID(N'app.RiskIssue'))
    CREATE INDEX IX_RiskIssue_AffectedDeliverable
        ON app.RiskIssue (AffectedDeliverableId, IsDeleted)
        WHERE AffectedDeliverableId IS NOT NULL;
GO

DECLARE @Lists TABLE (ListKey NVARCHAR(64));
INSERT INTO @Lists (ListKey) VALUES
    (N'risk-issue.issue-type'),
    (N'risk-issue.severity');

MERGE app.LookupList AS t
USING (SELECT ListKey FROM @Lists) AS s
ON t.ListKey = s.ListKey
WHEN NOT MATCHED THEN INSERT (ListKey) VALUES (s.ListKey);
GO

DECLARE @Seed TABLE (ListKey NVARCHAR(64), Label NVARCHAR(50), SortOrder INT, IsLocked BIT);
INSERT INTO @Seed (ListKey, Label, SortOrder, IsLocked) VALUES
    (N'risk-issue.issue-type', N'Request for Change', 1, 0),
    (N'risk-issue.issue-type', N'Off-specification',  2, 0),
    (N'risk-issue.issue-type', N'Problem/Concern',    3, 0),
    (N'risk-issue.severity',   N'Critical',           1, 0),
    (N'risk-issue.severity',   N'Major',              2, 0),
    (N'risk-issue.severity',   N'Moderate',           3, 0),
    (N'risk-issue.severity',   N'Minor',              4, 0);

-- Matching on the label (live or retired) never resurrects an option an Admin removed, and the
-- severity colours read like the priority list's, so Critical means the same at a glance.
MERGE app.LookupOption AS t
USING @Seed AS s
ON t.ListKey = s.ListKey AND t.Label = s.Label
WHEN NOT MATCHED THEN INSERT (ListKey, Label, SortOrder, IsLocked, Color, CreatedBy)
                      VALUES (s.ListKey, s.Label, s.SortOrder, s.IsLocked,
                              CASE s.Label
                                  WHEN N'Request for Change' THEN 'blue'
                                  WHEN N'Off-specification'  THEN 'orange'
                                  WHEN N'Problem/Concern'    THEN 'red'
                                  WHEN N'Critical'           THEN 'red'
                                  WHEN N'Major'              THEN 'orange'
                                  WHEN N'Moderate'           THEN 'yellow'
                                  WHEN N'Minor'              THEN 'gray'
                              END, 0);
GO
