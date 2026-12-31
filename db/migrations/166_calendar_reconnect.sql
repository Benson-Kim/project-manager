-- Connecting a calendar again keeps what was synced to it.
--   1. A disconnected connection stays, with its app calendar and event links but no sign-in, so the
--      same account finds them again. Each account of a provider has its own row; at most one of a
--      person's rows per provider is not disconnected.
--   2. AccountSubjectHash and AccountEmailHash say which account a row belongs to once its address
--      has been removed. They are keyed hashes made by the app: the database cannot make them.
--   3. ClientIdHash is the app registration the sign-in was made with.
--   4. LastErrorKind says what the last error was, so no reader has to match its wording.
-- Idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CalendarConnection', N'AccountSubjectHash') IS NULL
    ALTER TABLE app.CalendarConnection ADD AccountSubjectHash CHAR(64) NULL;
IF COL_LENGTH(N'app.CalendarConnection', N'AccountEmailHash') IS NULL
    ALTER TABLE app.CalendarConnection ADD AccountEmailHash CHAR(64) NULL;
IF COL_LENGTH(N'app.CalendarConnection', N'ClientIdHash') IS NULL
    ALTER TABLE app.CalendarConnection ADD ClientIdHash CHAR(64) NULL;
IF COL_LENGTH(N'app.CalendarConnection', N'LastErrorKind') IS NULL
    ALTER TABLE app.CalendarConnection ADD LastErrorKind NVARCHAR(20) NULL;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = N'CK_CalendarConnection_Status'
             AND parent_object_id = OBJECT_ID(N'app.CalendarConnection')
             AND definition NOT LIKE N'%disconnected%')
    ALTER TABLE app.CalendarConnection DROP CONSTRAINT CK_CalendarConnection_Status;
GO

IF OBJECT_ID(N'app.CK_CalendarConnection_Status', N'C') IS NULL
    ALTER TABLE app.CalendarConnection ADD CONSTRAINT CK_CalendarConnection_Status
        CHECK (Status IN (N'active', N'error', N'reconnect', N'disconnected'));
IF OBJECT_ID(N'app.CK_CalendarConnection_DisconnectedSignIn', N'C') IS NULL
    ALTER TABLE app.CalendarConnection ADD CONSTRAINT CK_CalendarConnection_DisconnectedSignIn
        CHECK (Status <> N'disconnected' OR DATALENGTH(EncryptedRefreshToken) = 0);
IF OBJECT_ID(N'app.CK_CalendarConnection_LastErrorKind', N'C') IS NULL
    ALTER TABLE app.CalendarConnection ADD CONSTRAINT CK_CalendarConnection_LastErrorKind
        CHECK (LastErrorKind IN (N'signin', N'busy', N'unreachable', N'setup', N'refused', N'full',
                                 N'someRefused', N'someUnreached'));
GO

IF EXISTS (SELECT 1 FROM sys.key_constraints
           WHERE name = N'UQ_CalendarConnection_UserProvider'
             AND parent_object_id = OBJECT_ID(N'app.CalendarConnection'))
    ALTER TABLE app.CalendarConnection DROP CONSTRAINT UQ_CalendarConnection_UserProvider;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = N'IX_CalendarConnection_UserProvider'
                 AND object_id = OBJECT_ID(N'app.CalendarConnection'))
    CREATE INDEX IX_CalendarConnection_UserProvider ON app.CalendarConnection (UserId, Provider);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = N'UX_CalendarConnection_Live'
                 AND object_id = OBJECT_ID(N'app.CalendarConnection'))
    CREATE UNIQUE INDEX UX_CalendarConnection_Live ON app.CalendarConnection (UserId, Provider)
        WHERE Status <> N'disconnected';
GO

-- Rows from before the column: the kind of the sentence they hold. Other text stays without one.
UPDATE app.CalendarConnection
SET LastErrorKind = CASE
        WHEN Status = N'reconnect' THEN N'signin'
        WHEN LastError LIKE N'% is busy. Sync will try again.' THEN N'busy'
        WHEN LastError = N'Could not reach the calendar. Sync will try again.' THEN N'unreachable'
        WHEN LastError LIKE N'% sync is not working in this version. Your connection is kept.' THEN N'setup'
        WHEN LastError LIKE N'% did not allow this. Your account or organisation may block it.' THEN N'refused'
        WHEN LastError LIKE N'% storage is full. Free some space, then sync again.' THEN N'full'
        WHEN LastError LIKE N'Some changes did not reach %. They will be tried again.' THEN N'someUnreached'
        WHEN LastError LIKE N'% refused some changes. They will be tried again.' THEN N'someRefused'
    END
WHERE LastErrorKind IS NULL AND (Status = N'reconnect' OR LastError IS NOT NULL);
GO
