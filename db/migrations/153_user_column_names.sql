-- 153_user_column_names.sql — the column names one person uses across the daily activity and to-do
--   lists, whatever project an entry belongs to (ADR-0067 amendment).
--   Everywhere = 1: the names the person chose to reuse in every project, in projects made later and
--     on the records that belong to none.
--   Everywhere = 0: names for the list of every project only, kept apart until they are reused.
--   NamesJson is the whole set, [{"key":"Task","label":"Job"}, ...]; a column left out of it has its
--     default name. A project's own names stay in app.<Entity>Label and are never written from here.
--   Preferences are not domain data: no soft delete, no audit rows (docs/STANDARDS.md §6).
-- Additive and idempotent: an older build ignores the table.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.UserColumnName', N'U') IS NULL
BEGIN
    CREATE TABLE app.UserColumnName (
        UserId       INT NOT NULL,
        ListName     VARCHAR(30) NOT NULL
                     CONSTRAINT CK_UserColumnName_ListName CHECK (ListName IN ('DailyActivity', 'TodoItem')),
        Everywhere   BIT NOT NULL,
        NamesJson    NVARCHAR(MAX) NOT NULL
                     CONSTRAINT CK_UserColumnName_NamesJson CHECK (ISJSON(NamesJson) = 1),
        UpdatedAtUtc DATETIME2 NOT NULL CONSTRAINT DF_UserColumnName_UpdatedAtUtc
                     DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_UserColumnName PRIMARY KEY (UserId, ListName, Everywhere),
        CONSTRAINT FK_UserColumnName_User_UserId FOREIGN KEY (UserId)
            REFERENCES auth.[User] (UserId)
    );
END;
GO
