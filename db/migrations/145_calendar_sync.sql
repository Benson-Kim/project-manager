-- 145_calendar_sync.sql
-- Two-way calendar sync with a connected Google, Microsoft or iCloud account.
--   1. app.CalendarConnection: one connected account per person and provider. The refresh token
--      (iCloud: the app-specific password) is stored only encrypted; the key never reaches the
--      database. TimeZone is the person's own zone, so a to-do at 09:00 lands at 09:00 where they
--      are, also when the sync runs with no one signed in.
--   2. app.CalendarEventLink: which event in the person's app calendar stands for which to-do, or
--      which occurrence of a repeating one, and a hash of what was last sent.
-- Both tables are read and written only through the calendar-connection procedures, and a person
-- reaches only their own rows. Idempotent.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.CalendarConnection', N'U') IS NULL
BEGIN
    CREATE TABLE app.CalendarConnection (
        CalendarConnectionId  INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_CalendarConnection PRIMARY KEY,
        UserId                INT            NOT NULL
            CONSTRAINT FK_CalendarConnection_User REFERENCES auth.[User](UserId),
        Provider              NVARCHAR(20)   NOT NULL
            CONSTRAINT CK_CalendarConnection_Provider CHECK (Provider IN (N'google', N'microsoft', N'icloud')),
        AccountEmail          NVARCHAR(320)  NULL,
        EncryptedRefreshToken VARBINARY(4000) NOT NULL,
        CalendarId            NVARCHAR(1024) NULL,
        TimeZone              NVARCHAR(64)   NOT NULL
            CONSTRAINT CK_CalendarConnection_TimeZone CHECK (LEN(TimeZone) > 0 AND TimeZone NOT LIKE N'%[^A-Za-z0-9_+/-]%'),
        SyncToken             NVARCHAR(MAX)  NULL,
        LastSyncUtc           DATETIME2      NULL,
        Status                NVARCHAR(20)   NOT NULL
            CONSTRAINT DF_CalendarConnection_Status DEFAULT (N'active')
            CONSTRAINT CK_CalendarConnection_Status CHECK (Status IN (N'active', N'error', N'reconnect')),
        LastError             NVARCHAR(400)  NULL,
        CreatedAtUtc          DATETIME2      NOT NULL
            CONSTRAINT DF_CalendarConnection_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
        RowVer                ROWVERSION     NOT NULL,
        CONSTRAINT UQ_CalendarConnection_UserProvider UNIQUE (UserId, Provider)
    );
END;
GO

IF OBJECT_ID(N'app.CalendarEventLink', N'U') IS NULL
BEGIN
    CREATE TABLE app.CalendarEventLink (
        CalendarEventLinkId  INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_CalendarEventLink PRIMARY KEY,
        CalendarConnectionId INT           NOT NULL
            CONSTRAINT FK_CalendarEventLink_Connection REFERENCES app.CalendarConnection(CalendarConnectionId)
            ON DELETE CASCADE,
        TodoItemId           INT           NOT NULL
            CONSTRAINT FK_CalendarEventLink_TodoItem REFERENCES app.TodoItem(TodoItemId),
        OccursOn             DATE          NULL,
        ExternalEventId      NVARCHAR(400) NOT NULL,
        ETag                 NVARCHAR(256) NULL,
        PushedHash           CHAR(64)      NOT NULL,
        UpdatedAtUtc         DATETIME2     NOT NULL
            CONSTRAINT DF_CalendarEventLink_UpdatedAtUtc DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT UQ_CalendarEventLink_Occurrence UNIQUE (CalendarConnectionId, TodoItemId, OccursOn),
        CONSTRAINT UQ_CalendarEventLink_External UNIQUE (CalendarConnectionId, ExternalEventId)
    );
END;
GO
