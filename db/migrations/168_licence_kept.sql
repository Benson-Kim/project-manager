-- 168_licence_kept.sql — the mark of an installation that was in use before the app first checked
--   its licence: such a copy keeps full use. One row or none. It is filled here only when an account
--   exists (a new installation has none yet) and no licence was ever written to this database (only
--   a build that checks its licence writes one). The mark is not signed.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.LicenceKept', N'U') IS NULL
    CREATE TABLE app.LicenceKept (
        KeptId        TINYINT      NOT NULL CONSTRAINT PK_LicenceKept PRIMARY KEY
                                            CONSTRAINT CK_LicenceKept_OneRow CHECK (KeptId = 1),
        RecordedAtUtc DATETIME2(0) NOT NULL CONSTRAINT DF_LicenceKept_RecordedAtUtc DEFAULT SYSUTCDATETIME()
    );
GO

IF NOT EXISTS (SELECT 1 FROM app.LicenceKept)
   AND EXISTS (SELECT 1 FROM auth.[User])
   AND NOT EXISTS (SELECT 1 FROM app.LicenceState WHERE JSON_QUERY(State, '$.licence') IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM app.LicenceUserState
                    WHERE JSON_QUERY(State, '$.usage') IS NOT NULL
                       OR JSON_VALUE(State, '$.stateMac') IS NOT NULL)
    INSERT app.LicenceKept (KeptId) VALUES (1);
GO
