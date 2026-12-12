-- 113_login_attempt_and_audit_indexes.sql — add WindowStartUtc index for bounded
-- auth.LoginAttempt cleanup, add forensic query indexes on audit.AuditLog, and
-- retire unused usp_LoginAttempt_Check. Idempotent: safe to re-run.
USE ProjectManager;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_LoginAttempt_WindowStartUtc'
      AND object_id = OBJECT_ID(N'auth.LoginAttempt')
)
BEGIN
    CREATE INDEX IX_LoginAttempt_WindowStartUtc
        ON auth.LoginAttempt (WindowStartUtc);
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_AuditLog_Action_OccurredAt'
      AND object_id = OBJECT_ID(N'audit.AuditLog')
)
BEGIN
    CREATE INDEX IX_AuditLog_Action_OccurredAt
        ON audit.AuditLog (Action, OccurredAtUtc DESC);
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_AuditLog_IpAddress_OccurredAt'
      AND object_id = OBJECT_ID(N'audit.AuditLog')
)
BEGIN
    CREATE INDEX IX_AuditLog_IpAddress_OccurredAt
        ON audit.AuditLog (IpAddress, OccurredAtUtc DESC)
        WHERE IpAddress IS NOT NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_AuditLog_Actor_OccurredAt'
      AND object_id = OBJECT_ID(N'audit.AuditLog')
)
BEGIN
    CREATE INDEX IX_AuditLog_Actor_OccurredAt
        ON audit.AuditLog (ActorUserId, OccurredAtUtc DESC)
        WHERE ActorUserId IS NOT NULL;
END;
GO

DROP PROCEDURE IF EXISTS dbo.usp_LoginAttempt_Check;
GO
