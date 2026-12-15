-- usp_Assignment_SyncProject — bring a whole project's assignment rows in line, for the writes
-- that change many records at once: a delete that takes children with it (a meeting, a board, a
-- checklist, a branch of the work breakdown), a restore from the recycle bin, a stakeholder
-- removed with its work handed on, two people merged. Only the records whose rows differ from
-- what they name are synced, one by one, through internal.usp_Assignment_SyncRecord.
-- Internal: after the caller's own access check; it refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Assignment_SyncProject
    @ActorUserId INT,
    @ProjectId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:Assignments are set inside the save of their record', 1;
    IF @ProjectId IS NULL
        RETURN;

    DECLARE @Records TABLE (
        EntityName NVARCHAR(100) NOT NULL,
        EntityId   INT           NOT NULL,
        PRIMARY KEY (EntityName, EntityId)
    );

    WITH wanted AS (
        SELECT s.EntityName, s.EntityId, s.PersonId, s.ProjectId, s.DueDate, s.[Status],
               COALESCE(NULLIF(LTRIM(RTRIM(s.WorkTitle)), N''),
                        LEFT(CONCAT(REPLACE(s.EntityName, N'app.', N''), N' #', s.EntityId), 300)) AS WorkTitle
        FROM dbo.ufn_Assignment_Source(NULL, NULL, @ProjectId) AS s
        WHERE s.PersonId IS NOT NULL
    ),
    held AS (
        SELECT a.EntityName, a.EntityId, a.PersonId, a.ProjectId, a.DueDate, a.[Status], a.WorkTitle
        FROM app.Assignment AS a
        WHERE a.ProjectId = @ProjectId AND a.IsDeleted = 0
    ),
    differ AS (
        SELECT EntityName, EntityId FROM (SELECT * FROM wanted EXCEPT SELECT * FROM held) AS x
        UNION
        SELECT EntityName, EntityId FROM (SELECT * FROM held EXCEPT SELECT * FROM wanted) AS y
    )
    INSERT INTO @Records (EntityName, EntityId)
    SELECT EntityName, EntityId FROM differ;

    DECLARE @EntityName NVARCHAR(100), @EntityId INT;
    DECLARE records CURSOR LOCAL FAST_FORWARD FOR
        SELECT EntityName, EntityId FROM @Records;
    OPEN records;
    FETCH NEXT FROM records INTO @EntityName, @EntityId;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        EXEC internal.usp_Assignment_SyncRecord
             @ActorUserId = @ActorUserId, @EntityName = @EntityName, @EntityId = @EntityId;
        FETCH NEXT FROM records INTO @EntityName, @EntityId;
    END;
    CLOSE records;
    DEALLOCATE records;
END;
GO
