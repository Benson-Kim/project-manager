-- 115_calendar_feed.sql — private calendar subscription links (ADR-0086 §2.1, §2.6).
-- Only the SHA-256 hash of a link's token is kept; the token itself is shown once. A person has at
-- most one live link: making a new one revokes the old.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.CalendarFeedToken', N'U') IS NULL
BEGIN
    CREATE TABLE app.CalendarFeedToken (
        CalendarFeedTokenId INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_CalendarFeedToken PRIMARY KEY,
        UserId INT NOT NULL
            CONSTRAINT FK_CalendarFeedToken_User REFERENCES auth.[User](UserId),
        TokenHash CHAR(64) NOT NULL, -- SHA-256, lower-case hex
        CreatedAtUtc DATETIME2(0) NOT NULL
            CONSTRAINT DF_CalendarFeedToken_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        LastUsedAtUtc DATETIME2(0) NULL,
        RevokedAtUtc DATETIME2(0) NULL
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_CalendarFeedToken_TokenHash')
    CREATE UNIQUE INDEX UX_CalendarFeedToken_TokenHash ON app.CalendarFeedToken (TokenHash);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_CalendarFeedToken_User_Live')
    CREATE UNIQUE INDEX UX_CalendarFeedToken_User_Live ON app.CalendarFeedToken (UserId)
        WHERE RevokedAtUtc IS NULL;
GO
