-- usp_DailyActivityColumnOption_Create — add a choice at the end of a choice column's list (ADR-0067).
-- Access: Contributor + daily-activities:create. At most 50 live choices; labels unique ignoring case.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivityColumnOption_Create
    @DailyActivityColumnId INT,
    @Label               NVARCHAR(200),
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Found BIT = 0, @ProjectId INT, @Kind VARCHAR(20);
    SELECT @Found = 1, @ProjectId = ProjectId, @Kind = Kind
    FROM app.DailyActivityColumn WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Column not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'daily-activities:create', @AllowProjectless = 1;

    IF @Kind <> 'choice'
        THROW 50004, N'VALIDATION:Only a choice list has choices', 1;
    SET @Label = TRIM(@Label);
    IF @Label IS NULL OR LEN(@Label) = 0 OR LEN(@Label) > 80
        THROW 50004, N'VALIDATION:A choice has 1 to 80 characters', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = DailyActivityColumnId FROM app.DailyActivityColumn WITH (UPDLOCK, HOLDLOCK)
    WHERE DailyActivityColumnId = @DailyActivityColumnId;

    IF (SELECT COUNT(*) FROM app.DailyActivityColumnOption
        WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0) >= 50
        THROW 50004, N'VALIDATION:A choice list has at most 50 choices', 1;
    IF EXISTS (SELECT 1 FROM app.DailyActivityColumnOption
               WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0
                 AND UPPER(Label) = UPPER(@Label))
        THROW 50005, N'DUPLICATE:This list already has that choice', 1;

    DECLARE @Sort INT = 1 + ISNULL((SELECT MAX(SortOrder) FROM app.DailyActivityColumnOption
                                    WHERE DailyActivityColumnId = @DailyActivityColumnId AND IsDeleted = 0), 0);
    INSERT INTO app.DailyActivityColumnOption (DailyActivityColumnId, ProjectId, Label, SortOrder, CreatedBy)
    VALUES (@DailyActivityColumnId, @ProjectId, @Label, @Sort, @ActorUserId);
    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.DailyActivityColumnOption', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(@Label, 255), N''),
            (SELECT @DailyActivityColumnId AS columnId, @Label AS label FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT DailyActivityColumnOptionId AS id, Label AS label, CAST(RowVer AS BIGINT) AS rowVer
    FROM app.DailyActivityColumnOption WHERE DailyActivityColumnOptionId = @Id;
END;
GO
