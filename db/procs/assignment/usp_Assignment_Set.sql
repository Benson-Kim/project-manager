-- usp_Assignment_Set — make the assignment index match one record (ADR-0083 Decision 5), the
-- way usp_Mention_Set does for mentions: the caller passes the full wanted list of people as a
-- JSON array of ids, and the rows are made to match that list and nothing else.
--   * A person who is not live in the directory is dropped, never refused: a save must not fail
--     because someone has since been merged away.
--   * '[]' takes every row off the record (a delete, or nobody assigned any more).
--   * Kept rows take the record's current project, title, due date, status and effort.
--   * @Shares (optional, JSON [{"personId":n,"effortHours":n,"allocationPct":n}]) gives one
--     person's own share where a record splits its effort; anyone not in it takes @EffortHours.
-- One audit row (SetAssignments) with the before and after lists, written only when something
-- changed, so re-saving a record that kept its people leaves no noise.
-- Internal: called by internal.usp_Assignment_SyncRecord inside the writer's own transaction, after
-- that writer's access check, so the business row and its index commit together or not at all.
-- It refuses to run outside a transaction. THROW 50004 VALIDATION on a malformed list.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Assignment_Set
    @ActorUserId INT,
    @ProjectId   INT,
    @EntityName  NVARCHAR(100),
    @EntityId    INT,
    @PersonIds   NVARCHAR(MAX),
    @WorkTitle   NVARCHAR(300),
    @DueDate     DATE,
    @Status      NVARCHAR(20),
    @EffortHours DECIMAL(9, 2),
    @Shares      NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:Assignments are set inside the save of their record', 1;
    IF NULLIF(LTRIM(RTRIM(@EntityName)), N'') IS NULL OR @EntityId IS NULL
        THROW 50004, N'VALIDATION:EntityName and EntityId are required', 1;
    IF @PersonIds IS NULL OR ISJSON(@PersonIds) = 0 OR LEFT(LTRIM(@PersonIds), 1) <> N'['
        THROW 50004, N'VALIDATION:PersonIds must be a JSON array', 1;
    IF @Shares IS NOT NULL AND (ISJSON(@Shares) = 0 OR LEFT(LTRIM(@Shares), 1) <> N'[')
        THROW 50004, N'VALIDATION:Shares must be a JSON array', 1;

    DECLARE @Wanted TABLE (
        PersonId      INT           NOT NULL PRIMARY KEY,
        EffortHours   DECIMAL(9, 2) NULL,
        AllocationPct DECIMAL(5, 2) NULL
    );
    INSERT INTO @Wanted (PersonId)
    SELECT DISTINCT TRY_CAST(j.[value] AS INT)
    FROM OPENJSON(@PersonIds) AS j
    WHERE TRY_CAST(j.[value] AS INT) IS NOT NULL;

    IF (SELECT COUNT(*) FROM @Wanted) > 200
        THROW 50004, N'VALIDATION:A record may be assigned to at most 200 people', 1;

    DELETE w
    FROM @Wanted AS w
    WHERE NOT EXISTS (SELECT 1 FROM app.Person AS p WITH (UPDLOCK, HOLDLOCK)
                      WHERE p.PersonId = w.PersonId AND p.IsDeleted = 0);

    SET @Status = CASE WHEN @Status IN (N'Done', N'OnHold') THEN @Status ELSE N'Open' END;
    SET @WorkTitle = COALESCE(NULLIF(LTRIM(RTRIM(@WorkTitle)), N''),
                              LEFT(CONCAT(REPLACE(@EntityName, N'app.', N''), N' #', @EntityId), 300));
    IF @EffortHours < 0 SET @EffortHours = NULL;

    UPDATE w
    SET EffortHours = CASE WHEN s.effortHours >= 0 THEN s.effortHours ELSE @EffortHours END,
        AllocationPct = CASE WHEN s.allocationPct BETWEEN 0 AND 100 THEN s.allocationPct END
    FROM @Wanted AS w
    LEFT JOIN OPENJSON(ISNULL(@Shares, N'[]'))
         WITH (personId INT '$.personId', effortHours DECIMAL(9, 2) '$.effortHours',
               allocationPct DECIMAL(5, 2) '$.allocationPct') AS s
      ON s.personId = w.PersonId;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT PersonId, ProjectId, WorkTitle, DueDate, [Status], EffortHours, AllocationPct
         FROM app.Assignment WITH (UPDLOCK, HOLDLOCK)
         WHERE EntityName = @EntityName AND EntityId = @EntityId AND IsDeleted = 0
         ORDER BY PersonId
         FOR JSON PATH, INCLUDE_NULL_VALUES);

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    UPDATE a SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.Assignment AS a
    WHERE a.EntityName = @EntityName AND a.EntityId = @EntityId AND a.IsDeleted = 0
      AND NOT EXISTS (SELECT 1 FROM @Wanted AS w WHERE w.PersonId = a.PersonId);

    UPDATE a
    SET ProjectId = @ProjectId, WorkTitle = @WorkTitle, DueDate = @DueDate, [Status] = @Status,
        EffortHours = w.EffortHours, AllocationPct = w.AllocationPct,
        UpdatedAtUtc = @Now, UpdatedBy = @ActorUserId
    FROM app.Assignment AS a
    JOIN @Wanted AS w ON w.PersonId = a.PersonId
    WHERE a.EntityName = @EntityName AND a.EntityId = @EntityId AND a.IsDeleted = 0
      AND EXISTS (SELECT a.ProjectId, a.WorkTitle, a.DueDate, a.[Status], a.EffortHours, a.AllocationPct
                  EXCEPT
                  SELECT @ProjectId, @WorkTitle, @DueDate, @Status, w.EffortHours, w.AllocationPct);

    INSERT INTO app.Assignment (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status],
                                EffortHours, AllocationPct, CreatedBy)
    SELECT w.PersonId, @ProjectId, @EntityName, @EntityId, @WorkTitle, @DueDate, @Status,
           w.EffortHours, w.AllocationPct, @ActorUserId
    FROM @Wanted AS w
    WHERE NOT EXISTS (SELECT 1 FROM app.Assignment AS a
                      WHERE a.EntityName = @EntityName AND a.EntityId = @EntityId
                        AND a.PersonId = w.PersonId AND a.IsDeleted = 0);

    DECLARE @After NVARCHAR(MAX) =
        (SELECT PersonId, ProjectId, WorkTitle, DueDate, [Status], EffortHours, AllocationPct
         FROM app.Assignment
         WHERE EntityName = @EntityName AND EntityId = @EntityId AND IsDeleted = 0
         ORDER BY PersonId
         FOR JSON PATH, INCLUDE_NULL_VALUES);

    IF ISNULL(@Before, N'') <> ISNULL(@After, N'')
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName,
                                    BeforeJson, AfterJson)
        VALUES (@ActorUserId, N'SetAssignments', @EntityName, CAST(@EntityId AS NVARCHAR(64)), @ProjectId,
                LEFT(@WorkTitle, 255), @Before, @After);
END;
GO
