-- usp_Project_CloneColumns — copy what a project added to its registers (requirements, to-dos,
-- daily activities, suppliers, keywords: renamed built-in column labels, added columns and their
-- choices) into a project being cloned (ADR-0092). Values typed into those columns stay behind. A
-- register whose section the actor may not read on the source project is left out.
-- Internal: runs inside usp_Project_Clone's transaction, after its access check; it refuses to run
-- outside one. THROW 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Project_CloneColumns
    @SourceProjectId INT,
    @NewProjectId    INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:Register columns are copied inside a project clone', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @Readable TABLE ([Module] NVARCHAR(50) PRIMARY KEY);
    INSERT INTO @Readable ([Module])
    SELECT m.[Module]
    FROM (VALUES (N'requirements'), (N'todo-items'), (N'daily-activities'), (N'suppliers'), (N'keywords'))
         AS m ([Module])
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @SourceProjectId, m.[Module]) AS cr
    WHERE cr.CanRead = 1;

    DECLARE @Map TABLE (OldId INT PRIMARY KEY, NewId INT NOT NULL);

    IF EXISTS (SELECT 1 FROM @Readable WHERE [Module] = N'requirements')
    BEGIN
        INSERT INTO app.RequirementLabel (ProjectId, ColumnKey, Label, CreatedBy)
        SELECT @NewProjectId, l.ColumnKey, l.Label, @ActorUserId
        FROM app.RequirementLabel AS l
        WHERE l.ProjectId = @SourceProjectId;

        MERGE app.RequirementColumn AS t
        USING (SELECT c.RequirementColumnId, c.Name, c.Kind, c.SortOrder
               FROM app.RequirementColumn AS c
               WHERE c.ProjectId = @SourceProjectId AND c.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, Name, Kind, SortOrder, CreatedBy)
            VALUES (@NewProjectId, s.Name, s.Kind, s.SortOrder, @ActorUserId)
        OUTPUT s.RequirementColumnId, inserted.RequirementColumnId INTO @Map (OldId, NewId);

        INSERT INTO app.RequirementColumnOption (RequirementColumnId, ProjectId, Label, SortOrder, CreatedBy)
        SELECT m.NewId, @NewProjectId, o.Label, o.SortOrder, @ActorUserId
        FROM app.RequirementColumnOption AS o
        JOIN @Map AS m ON m.OldId = o.RequirementColumnId
        WHERE o.IsDeleted = 0;
        DELETE FROM @Map;
    END;

    IF EXISTS (SELECT 1 FROM @Readable WHERE [Module] = N'todo-items')
    BEGIN
        -- The copy keeps when each name was given, which decides it against a person's reused names.
        INSERT INTO app.TodoItemLabel (ProjectId, ColumnKey, Label, CreatedAtUtc, CreatedBy)
        SELECT @NewProjectId, l.ColumnKey, l.Label, COALESCE(l.UpdatedAtUtc, l.CreatedAtUtc), @ActorUserId
        FROM app.TodoItemLabel AS l
        WHERE l.ProjectId = @SourceProjectId;

        MERGE app.TodoItemColumn AS t
        USING (SELECT c.TodoItemColumnId, c.Name, c.Kind, c.SortOrder
               FROM app.TodoItemColumn AS c
               WHERE c.ProjectId = @SourceProjectId AND c.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, Name, Kind, SortOrder, CreatedBy)
            VALUES (@NewProjectId, s.Name, s.Kind, s.SortOrder, @ActorUserId)
        OUTPUT s.TodoItemColumnId, inserted.TodoItemColumnId INTO @Map (OldId, NewId);

        INSERT INTO app.TodoItemColumnOption (TodoItemColumnId, ProjectId, Label, SortOrder, CreatedBy)
        SELECT m.NewId, @NewProjectId, o.Label, o.SortOrder, @ActorUserId
        FROM app.TodoItemColumnOption AS o
        JOIN @Map AS m ON m.OldId = o.TodoItemColumnId
        WHERE o.IsDeleted = 0;
        DELETE FROM @Map;
    END;

    IF EXISTS (SELECT 1 FROM @Readable WHERE [Module] = N'daily-activities')
    BEGIN
        -- The copy keeps when each name was given, which decides it against a person's reused names.
        INSERT INTO app.DailyActivityLabel (ProjectId, ColumnKey, Label, CreatedAtUtc, CreatedBy)
        SELECT @NewProjectId, l.ColumnKey, l.Label, COALESCE(l.UpdatedAtUtc, l.CreatedAtUtc), @ActorUserId
        FROM app.DailyActivityLabel AS l
        WHERE l.ProjectId = @SourceProjectId;

        MERGE app.DailyActivityColumn AS t
        USING (SELECT c.DailyActivityColumnId, c.Name, c.Kind, c.SortOrder
               FROM app.DailyActivityColumn AS c
               WHERE c.ProjectId = @SourceProjectId AND c.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, Name, Kind, SortOrder, CreatedBy)
            VALUES (@NewProjectId, s.Name, s.Kind, s.SortOrder, @ActorUserId)
        OUTPUT s.DailyActivityColumnId, inserted.DailyActivityColumnId INTO @Map (OldId, NewId);

        INSERT INTO app.DailyActivityColumnOption (DailyActivityColumnId, ProjectId, Label, SortOrder, CreatedBy)
        SELECT m.NewId, @NewProjectId, o.Label, o.SortOrder, @ActorUserId
        FROM app.DailyActivityColumnOption AS o
        JOIN @Map AS m ON m.OldId = o.DailyActivityColumnId
        WHERE o.IsDeleted = 0;
        DELETE FROM @Map;
    END;

    IF EXISTS (SELECT 1 FROM @Readable WHERE [Module] = N'suppliers')
    BEGIN
        INSERT INTO app.SupplierLabel (ProjectId, ColumnKey, Label, CreatedBy)
        SELECT @NewProjectId, l.ColumnKey, l.Label, @ActorUserId
        FROM app.SupplierLabel AS l
        WHERE l.ProjectId = @SourceProjectId;

        MERGE app.SupplierColumn AS t
        USING (SELECT c.SupplierColumnId, c.Name, c.Kind, c.SortOrder
               FROM app.SupplierColumn AS c
               WHERE c.ProjectId = @SourceProjectId AND c.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, Name, Kind, SortOrder, CreatedBy)
            VALUES (@NewProjectId, s.Name, s.Kind, s.SortOrder, @ActorUserId)
        OUTPUT s.SupplierColumnId, inserted.SupplierColumnId INTO @Map (OldId, NewId);

        INSERT INTO app.SupplierColumnOption (SupplierColumnId, ProjectId, Label, SortOrder, CreatedBy)
        SELECT m.NewId, @NewProjectId, o.Label, o.SortOrder, @ActorUserId
        FROM app.SupplierColumnOption AS o
        JOIN @Map AS m ON m.OldId = o.SupplierColumnId
        WHERE o.IsDeleted = 0;
        DELETE FROM @Map;
    END;

    IF EXISTS (SELECT 1 FROM @Readable WHERE [Module] = N'keywords')
    BEGIN
        INSERT INTO app.KeywordLabel (ProjectId, ColumnKey, Label, CreatedBy)
        SELECT @NewProjectId, l.ColumnKey, l.Label, @ActorUserId
        FROM app.KeywordLabel AS l
        WHERE l.ProjectId = @SourceProjectId;

        MERGE app.KeywordColumn AS t
        USING (SELECT c.KeywordColumnId, c.Name, c.Kind, c.SortOrder
               FROM app.KeywordColumn AS c
               WHERE c.ProjectId = @SourceProjectId AND c.IsDeleted = 0) AS s
        ON 1 = 0
        WHEN NOT MATCHED THEN
            INSERT (ProjectId, Name, Kind, SortOrder, CreatedBy)
            VALUES (@NewProjectId, s.Name, s.Kind, s.SortOrder, @ActorUserId)
        OUTPUT s.KeywordColumnId, inserted.KeywordColumnId INTO @Map (OldId, NewId);

        INSERT INTO app.KeywordColumnOption (KeywordColumnId, ProjectId, Label, SortOrder, CreatedBy)
        SELECT m.NewId, @NewProjectId, o.Label, o.SortOrder, @ActorUserId
        FROM app.KeywordColumnOption AS o
        JOIN @Map AS m ON m.OldId = o.KeywordColumnId
        WHERE o.IsDeleted = 0;
    END;
END;
GO
