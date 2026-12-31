-- usp_ProjectFieldLabel_Save — saves the names of the four built-in project fields together,
--   all or nothing, so two names can be swapped in one save.
-- @LabelsJson: [{"fieldKey": "DO", "label": "…" | null, "rowVer": 123 | null}], every field once.
--   A null label, or one equal to the original name, means the original name (no row). "rowVer" is
--   the version the person loaded, null when the field had no name of its own; a name changed,
--   added or removed since is CONFLICT 50002.
-- @BuiltInJson: [{"key": "DO", "name": "DO"}], the fields and their original names, from the app.
-- Access: Admins, and Managers of a live project (dbo.ufn_LookupList_CanEdit).
-- The four resulting names differ ignoring case. Audits one row per name that changed.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectFieldLabel_Save
    @LabelsJson  NVARCHAR(MAX),
    @BuiltInJson NVARCHAR(MAX),
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF NOT EXISTS (SELECT 1 FROM dbo.ufn_LookupList_CanEdit(@ActorRole, @ActorUserId) WHERE CanEdit = 1)
        THROW 50003, N'FORBIDDEN_ROW:Only administrators and project managers can rename these fields', 1;

    IF @LabelsJson IS NULL OR ISJSON(@LabelsJson) <> 1 OR LEFT(LTRIM(@LabelsJson), 1) <> N'['
       OR @BuiltInJson IS NULL OR ISJSON(@BuiltInJson) <> 1
        THROW 50004, N'VALIDATION:Names must be a JSON array', 1;
    IF EXISTS (SELECT 1 FROM OPENJSON(@LabelsJson) WHERE [type] <> 5)
        THROW 50004, N'VALIDATION:Each name must be an object', 1;

    DECLARE @BuiltIn TABLE (FieldKey VARCHAR(64) NOT NULL PRIMARY KEY, Name NVARCHAR(80) NOT NULL);
    INSERT INTO @BuiltIn (FieldKey, Name)
    SELECT [key], name
    FROM OPENJSON(@BuiltInJson) WITH ([key] VARCHAR(64) '$.key', name NVARCHAR(80) '$.name');

    DECLARE @Raw TABLE (FieldKey NVARCHAR(200) NULL, Label NVARCHAR(MAX) NULL, RawVer NVARCHAR(40) NULL);
    INSERT INTO @Raw (FieldKey, Label, RawVer)
    SELECT fieldKey, TRIM(label), rowVer
    FROM OPENJSON(@LabelsJson)
         WITH (fieldKey NVARCHAR(200) '$.fieldKey', label NVARCHAR(MAX) '$.label',
               rowVer NVARCHAR(40) '$.rowVer');

    IF EXISTS (SELECT 1 FROM @Raw r
               WHERE NOT EXISTS (SELECT 1 FROM @BuiltIn b
                                 WHERE b.FieldKey = r.FieldKey COLLATE Latin1_General_100_BIN2))
       OR EXISTS (SELECT 1 FROM @Raw GROUP BY FieldKey HAVING COUNT(*) > 1)
       OR (SELECT COUNT(*) FROM @Raw) <> (SELECT COUNT(*) FROM @BuiltIn)
        THROW 50004, N'VALIDATION:Each field must be named once', 1;
    IF EXISTS (SELECT 1 FROM @Raw WHERE Label IS NOT NULL AND (LEN(Label) = 0 OR LEN(Label) > 80))
        THROW 50004, N'VALIDATION:Each name needs 1 to 80 characters', 1;
    IF EXISTS (SELECT 1 FROM @Raw WHERE RawVer IS NOT NULL AND TRY_CAST(RawVer AS BIGINT) IS NULL)
        THROW 50004, N'VALIDATION:Each version must be a number', 1;

    DECLARE @In TABLE (
        FieldKey VARCHAR(64)  NOT NULL PRIMARY KEY,
        Label    NVARCHAR(80) NULL,
        Shown    NVARCHAR(80) NOT NULL,
        RowVer   BIGINT       NULL
    );
    INSERT INTO @In (FieldKey, Label, Shown, RowVer)
    SELECT b.FieldKey,
           CASE WHEN r.Label = b.Name COLLATE Latin1_General_100_BIN2 THEN NULL ELSE r.Label END,
           ISNULL(r.Label, b.Name),
           TRY_CAST(r.RawVer AS BIGINT)
    FROM @Raw r
    JOIN @BuiltIn b ON b.FieldKey = r.FieldKey;

    IF EXISTS (SELECT 1 FROM @In
               GROUP BY Shown COLLATE Latin1_General_100_CI_AS HAVING COUNT(*) > 1)
        THROW 50004, N'VALIDATION:Each field needs a different name', 1;

    BEGIN TRAN;

    DECLARE @Lock INT;
    EXEC @Lock = sp_getapplock @Resource = N'project-field-labels', @LockMode = 'Exclusive',
                               @LockOwner = 'Transaction', @LockTimeout = 15000;
    IF @Lock < 0
        THROW 50999, N'INTERNAL:The field names are busy', 1;

    IF EXISTS (SELECT 1
               FROM @In i
               LEFT JOIN app.ProjectFieldLabel l ON l.FieldKey = i.FieldKey
               WHERE (l.FieldKey IS NULL AND i.RowVer IS NOT NULL)
                  OR (l.FieldKey IS NOT NULL
                      AND (i.RowVer IS NULL OR i.RowVer <> CAST(l.RowVer AS BIGINT))))
        THROW 50002, N'CONFLICT:Someone else changed these names', 1;

    DECLARE @Changed TABLE (
        FieldKey VARCHAR(64)  NOT NULL PRIMARY KEY,
        OldLabel NVARCHAR(80) NULL,
        NewLabel NVARCHAR(80) NULL,
        Shown    NVARCHAR(80) NOT NULL
    );
    INSERT INTO @Changed (FieldKey, OldLabel, NewLabel, Shown)
    SELECT i.FieldKey, l.Label, i.Label, ISNULL(i.Label, i.Shown)
    FROM @In i
    LEFT JOIN app.ProjectFieldLabel l ON l.FieldKey = i.FieldKey
    WHERE (l.Label IS NULL AND i.Label IS NOT NULL)
       OR (l.Label IS NOT NULL AND i.Label IS NULL)
       OR l.Label <> i.Label COLLATE Latin1_General_100_BIN2;

    DELETE l
    FROM app.ProjectFieldLabel l
    JOIN @Changed c ON c.FieldKey = l.FieldKey
    WHERE c.NewLabel IS NULL;

    UPDATE l SET Label = c.NewLabel, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM app.ProjectFieldLabel l
    JOIN @Changed c ON c.FieldKey = l.FieldKey
    WHERE c.NewLabel IS NOT NULL;

    INSERT INTO app.ProjectFieldLabel (FieldKey, Label, CreatedBy)
    SELECT c.FieldKey, c.NewLabel, @ActorUserId
    FROM @Changed c
    WHERE c.OldLabel IS NULL AND c.NewLabel IS NOT NULL;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, N'Rename', N'app.ProjectFieldLabel', c.FieldKey, c.Shown,
           (SELECT c.OldLabel AS label FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
           (SELECT c.NewLabel AS label FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM @Changed c;

    COMMIT;

    SELECT FieldKey, Label, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.ProjectFieldLabel;
END;
GO
