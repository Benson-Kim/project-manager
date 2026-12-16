-- usp_UserColumnName_Save — replaces the actor's own column names for one list (ADR-0067).
--   @Everywhere = 1: reuse them in every project, in projects made later and on the records that
--     belong to none; the list of every project then follows them too. 0: that list alone.
-- @NamesJson: [{"key":"Task","label":"Job"}, ...], the whole set; a column left out has its default
--   name. @BuiltInJson: the built-in columns' keys and default names, from the app's one list.
-- Keyed by the authenticated actor. Preferences are exempt from audit (docs/STANDARDS.md §6).
-- THROW 50004 VALIDATION : an unknown column, a column named twice, or a name not 1 to 80 characters.
-- THROW 50005 DUPLICATE  : two columns would show the same name.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_UserColumnName_Save
    @ListName    VARCHAR(30),
    @Everywhere  BIT,
    @NamesJson   NVARCHAR(MAX),
    @BuiltInJson NVARCHAR(MAX),
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @ListName IS NULL OR @ListName NOT IN ('DailyActivity', 'TodoItem') OR @Everywhere IS NULL
        THROW 50004, N'VALIDATION:This list has no names of your own', 1;
    IF ISNULL(ISJSON(@NamesJson), 0) = 0 OR ISNULL(ISJSON(@BuiltInJson), 0) = 0
        THROW 50004, N'VALIDATION:The columns are missing', 1;

    DECLARE @Names TABLE (ColumnKey VARCHAR(64) NULL, Label NVARCHAR(200) NULL);
    INSERT INTO @Names (ColumnKey, Label)
    SELECT [key], TRIM([label])
    FROM OPENJSON(@NamesJson) WITH ([key] VARCHAR(64) '$.key', [label] NVARCHAR(200) '$.label');

    DECLARE @BuiltIn TABLE (ColumnKey VARCHAR(64) NOT NULL, Name NVARCHAR(80) NOT NULL);
    INSERT INTO @BuiltIn (ColumnKey, Name)
    SELECT [key], [name]
    FROM OPENJSON(@BuiltInJson) WITH ([key] VARCHAR(64) '$.key', [name] NVARCHAR(80) '$.name');

    IF EXISTS (SELECT 1 FROM @Names AS n
               WHERE n.Label IS NULL OR LEN(n.Label) = 0 OR LEN(n.Label) > 80
                  OR NOT EXISTS (SELECT 1 FROM @BuiltIn AS b WHERE b.ColumnKey = n.ColumnKey))
       OR EXISTS (SELECT 1 FROM @Names GROUP BY ColumnKey HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:A column name has 1 to 80 characters and belongs to one column', 1;

    IF EXISTS (SELECT 1
               FROM @BuiltIn AS b
               LEFT JOIN @Names AS n ON n.ColumnKey = b.ColumnKey
               GROUP BY UPPER(COALESCE(n.Label, b.Name))
               HAVING COUNT(*) > 1)
        THROW 50005, N'DUPLICATE:Another column already has that name', 1;

    DECLARE @Clean NVARCHAR(MAX) =
        ISNULL((SELECT ColumnKey AS [key], Label AS [label] FROM @Names FOR JSON PATH), N'[]');

    BEGIN TRAN;

    MERGE app.UserColumnName WITH (HOLDLOCK) AS target
    USING (SELECT @ActorUserId AS UserId, @ListName AS ListName, @Everywhere AS Everywhere) AS source
        ON target.UserId = source.UserId AND target.ListName = source.ListName
           AND target.Everywhere = source.Everywhere
    WHEN MATCHED THEN
        UPDATE SET NamesJson = @Clean, UpdatedAtUtc = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
        INSERT (UserId, ListName, Everywhere, NamesJson)
        VALUES (@ActorUserId, @ListName, @Everywhere, @Clean);

    -- Names reused everywhere reach the list of every project as well.
    IF @Everywhere = 1
        DELETE FROM app.UserColumnName
        WHERE UserId = @ActorUserId AND ListName = @ListName AND Everywhere = 0;

    COMMIT;
END;
GO
