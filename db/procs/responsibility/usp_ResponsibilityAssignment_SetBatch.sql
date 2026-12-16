-- usp_ResponsibilityAssignment_SetBatch — applies up to 250 responsibility matrix cell writes
-- inside one SQL transaction by looping through OPENJSON and invoking usp_ResponsibilityAssignment_Set
-- per row with @EmitResult = 0 (saving N-1 Node-to-SQL round trips while preserving every compare-and-set,
-- OnePerRow, KeyDeliverableAssignee sync, RowVer bump, and audit rule).
-- Access: Manager with stakeholders:update on @ProjectId (dbo.usp_Project_AssertAccess).
-- Entity app.ResponsibilityAssignment. Module: responsibility (migration 071).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ResponsibilityAssignment_SetBatch
    @ProjectId              INT,
    @ResponsibilityMatrixId INT,
    @WritesJson             NVARCHAR(MAX),
    @ActorUserId            INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'stakeholders:update', @AllowProjectless = 0;

    IF @WritesJson IS NULL OR ISJSON(@WritesJson) <> 1 OR LEFT(LTRIM(@WritesJson), 1) <> N'['
        THROW 50004, N'VALIDATION:WritesJson must be a JSON array', 1;

    IF EXISTS (SELECT 1 FROM OPENJSON(@WritesJson) WHERE [type] <> 5)
        THROW 50004, N'VALIDATION:Every write must be a JSON object', 1;

    DECLARE @Items TABLE (
        Ordinal          INT IDENTITY(1,1) PRIMARY KEY,
        KeyDeliverableId INT           NULL,
        DecisionId       INT           NULL,
        StakeholderId    INT           NULL,
        RoleCode         NVARCHAR(40)  NULL,
        ExpectedRoleCode NVARCHAR(40)  NULL
    );

    INSERT INTO @Items (KeyDeliverableId, DecisionId, StakeholderId, RoleCode, ExpectedRoleCode)
    SELECT w.keyDeliverableId, w.decisionId, w.stakeholderId, w.roleCode, w.expectedRoleCode
    FROM OPENJSON(@WritesJson) AS j
    CROSS APPLY OPENJSON(j.[value]) WITH (
        keyDeliverableId INT          '$.keyDeliverableId',
        decisionId       INT          '$.decisionId',
        stakeholderId    INT          '$.stakeholderId',
        roleCode         NVARCHAR(40) '$.roleCode',
        expectedRoleCode NVARCHAR(40) '$.expectedRoleCode'
    ) AS w
    ORDER BY CAST(j.[key] AS INT);

    DECLARE @Total INT = @@ROWCOUNT;
    IF @Total = 0 OR @Total > 250
        THROW 50004, N'VALIDATION:Batch must contain between 1 and 250 writes', 1;

    IF EXISTS (SELECT 1 FROM @Items WHERE StakeholderId IS NULL OR StakeholderId <= 0)
        THROW 50004, N'VALIDATION:Every write requires a valid stakeholderId', 1;

    DECLARE @Results TABLE (
        Ordinal              INT          PRIMARY KEY,
        RoleCode             NVARCHAR(40) NULL,
        KeyDeliverableRowVer BIGINT       NULL
    );

    BEGIN TRAN;

    DECLARE @Idx INT = 1,
            @KdId INT,
            @DecId INT,
            @StId INT,
            @Role NVARCHAR(40),
            @Expected NVARCHAR(40),
            @OutRole NVARCHAR(40),
            @OutRowVer BIGINT;

    WHILE @Idx <= @Total
    BEGIN
        SELECT @KdId = KeyDeliverableId,
               @DecId = DecisionId,
               @StId = StakeholderId,
               @Role = RoleCode,
               @Expected = ExpectedRoleCode
        FROM @Items
        WHERE Ordinal = @Idx;

        SET @OutRole = NULL;
        SET @OutRowVer = NULL;

        EXEC dbo.usp_ResponsibilityAssignment_Set
             @ProjectId = @ProjectId,
             @ResponsibilityMatrixId = @ResponsibilityMatrixId,
             @KeyDeliverableId = @KdId,
             @DecisionId = @DecId,
             @StakeholderId = @StId,
             @RoleCode = @Role,
             @ExpectedRoleCode = @Expected,
             @MoveSingle = 0,
             @ActorUserId = @ActorUserId,
             @EmitResult = 0,
             @OutRoleCode = @OutRole OUTPUT,
             @OutKeyDeliverableRowVer = @OutRowVer OUTPUT;

        INSERT INTO @Results (Ordinal, RoleCode, KeyDeliverableRowVer)
        VALUES (@Idx, @OutRole, @OutRowVer);

        SET @Idx += 1;
    END;

    COMMIT;

    SELECT RoleCode, KeyDeliverableRowVer
    FROM @Results
    ORDER BY Ordinal;
END;
GO
