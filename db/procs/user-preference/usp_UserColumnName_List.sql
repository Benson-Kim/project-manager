-- usp_UserColumnName_List — the actor's own column names for the list of every project (ADR-0067):
--   the names kept for that list alone, or else the ones they reuse everywhere. No rows = defaults.
-- Keyed by the authenticated actor: it can only ever read their own names.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_UserColumnName_List
    @ListName    VARCHAR(30),
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT j.[key] AS ColumnKey, j.[label] AS Label, CAST(NULL AS BIGINT) AS RowVer, CAST(1 AS BIT) AS Mine
    FROM (SELECT TOP (1) NamesJson
          FROM app.UserColumnName
          WHERE UserId = @ActorUserId AND ListName = @ListName
          ORDER BY Everywhere) AS n
    CROSS APPLY OPENJSON(n.NamesJson) WITH ([key] VARCHAR(64) '$.key', [label] NVARCHAR(80) '$.label') AS j
    ORDER BY j.[key];
END;
GO
