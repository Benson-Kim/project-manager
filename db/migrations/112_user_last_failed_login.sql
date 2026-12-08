-- 112_user_last_failed_login.sql — track the timestamp of the last failed
-- sign-in attempt on auth.[User] so isolated failed attempts decay after
-- 30 minutes instead of accumulating forever. Idempotent: safe to re-run.
USE ProjectManager;
GO

IF COL_LENGTH(N'auth.[User]', N'LastFailedLoginUtc') IS NULL
BEGIN
    ALTER TABLE auth.[User]
        ADD LastFailedLoginUtc DATETIME2 NULL;
END;
GO
