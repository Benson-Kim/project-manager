-- usp_DailyActivityLabel_List — the project's own names for built-in register columns (ADR-0067).
-- Row-level access: the project must be accessible at Viewer.
-- @ProjectId NULL is the shared space: the records that belong to no project (migration 110).
-- Names the actor reuses everywhere (app.UserColumnName, migration 153) show here too, for them
--   only. Mine = 1 when they have one for the column; RowVer is the space's own name's, NULL without one.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityLabel_List
    @ProjectId   INT = NULL,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'daily-activities:read', @AllowProjectless = 1;

    -- The actor's reused names against the space's: whichever was given last shows. A reused name
    -- that another column of this space already shows is left out, so no two headings read alike.
    WITH Own AS (
        SELECT j.[key] AS ColumnKey, j.[label] AS Label, n.UpdatedAtUtc AS GivenAtUtc
        FROM app.UserColumnName AS n
        CROSS APPLY OPENJSON(n.NamesJson)
            WITH ([key] VARCHAR(64) '$.key', [label] NVARCHAR(80) '$.label') AS j
        WHERE n.UserId = @ActorUserId AND n.ListName = 'DailyActivity' AND n.Everywhere = 1
          AND NOT EXISTS (SELECT 1 FROM app.DailyActivityColumn AS c
                          WHERE ISNULL(c.ProjectId, 0) = ISNULL(@ProjectId, 0) AND c.IsDeleted = 0
                            AND UPPER(c.Name) = UPPER(j.[label]))
          AND NOT EXISTS (SELECT 1 FROM app.DailyActivityLabel AS l
                          WHERE ISNULL(l.ProjectId, 0) = ISNULL(@ProjectId, 0)
                            AND l.ColumnKey <> j.[key]
                            AND COALESCE(l.UpdatedAtUtc, l.CreatedAtUtc) > n.UpdatedAtUtc
                            AND UPPER(l.Label) = UPPER(j.[label]))
    ),
    Space AS (
        SELECT ColumnKey, Label, CAST(RowVer AS BIGINT) AS RowVer,
               COALESCE(UpdatedAtUtc, CreatedAtUtc) AS GivenAtUtc
        FROM app.DailyActivityLabel
        WHERE ISNULL(ProjectId, 0) = ISNULL(@ProjectId, 0)
    )
    SELECT COALESCE(s.ColumnKey, o.ColumnKey) AS ColumnKey,
           CASE WHEN o.ColumnKey IS NULL OR s.GivenAtUtc > o.GivenAtUtc THEN s.Label ELSE o.Label END AS Label,
           s.RowVer,
           CAST(CASE WHEN o.ColumnKey IS NULL THEN 0 ELSE 1 END AS BIT) AS Mine
    FROM Space AS s
    FULL JOIN Own AS o ON o.ColumnKey = s.ColumnKey
    ORDER BY ColumnKey;
END;
GO
