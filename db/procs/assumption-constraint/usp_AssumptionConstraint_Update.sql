-- usp_AssumptionConstraint_Update — full-row update with rowversion concurrency (50002 CONFLICT) + in-transaction audit.
-- Project ownership check: @ActorUserId must be an assignee of the record's current project (FORBIDDEN_ROW 50003).
-- Admin role bypass: an Admin actor (role read from auth.User) skips the ProjectAssignee check.
-- ProjectId is immutable: the stored project is always kept; @ProjectId is accepted for
--   the action-layer form contract but ignored (prevents cross-project record relocation
--   via forged payload — Codex review comment #4162765942).
-- Vocabulary enforcement: Type must be Assumption | Constraint | NULL; Impact must be High | Medium | Low | NULL.
-- Dropdown values (ADR-0022): Type, Impact and Validated must be live options of their lists, or
--   unchanged (VALIDATION 50004), and are stored as listed.
-- [IsValidated] is derived, not supplied (migration 053, ADR-0054): the Validated list's Yes is
--   the locked label it reads, so the retained BIT stays correct for a rolled-back release.
-- Entity app.AssumptionConstraint (source: tblAssumptionsConstraints). Module: assumptions-constraints (#13).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_AssumptionConstraint_Update
    @AssumptionConstraintId INT,
    @ProjectId              INT,          -- accepted but ignored; ProjectId is immutable
    @Type                   NVARCHAR(255)  = NULL,
    @Description            NVARCHAR(MAX)  = NULL,
    @Validated              NVARCHAR(50)   = NULL,
    @Impact                 NVARCHAR(255)  = NULL,
    @RowVer                 BIGINT,
    @ActorUserId            INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT, @CurrentType NVARCHAR(255),
            @CurrentImpact NVARCHAR(255), @CurrentValidated NVARCHAR(50);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @RowProjectId = ProjectId,
           @CurrentType = [Type], @CurrentImpact = Impact, @CurrentValidated = [Validated]
    FROM app.AssumptionConstraint WHERE AssumptionConstraintId = @AssumptionConstraintId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:AssumptionConstraint not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'assumptions-constraints:update', @AllowProjectless = 0;
    SET @ProjectId = @RowProjectId;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:AssumptionConstraint was modified by someone else', 1;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'assumption-constraint.type', @Label = @Type OUTPUT,
         @CurrentLabel = @CurrentType;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'assumption-constraint.impact', @Label = @Impact OUTPUT,
         @CurrentLabel = @CurrentImpact;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'assumption-constraint.validated', @Label = @Validated OUTPUT,
         @CurrentLabel = @CurrentValidated;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT AssumptionConstraintId, [ProjectId], [Type], [Description], [Validated], [IsValidated], [Impact], [MitigationPlan]
         FROM app.AssumptionConstraint WHERE AssumptionConstraintId = @AssumptionConstraintId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.AssumptionConstraint SET
        -- ProjectId intentionally omitted — immutable after creation.
        [Type] = @Type,
        [Description] = @Description,
        [Validated] = @Validated,
        [IsValidated] = CASE WHEN @Validated = N'Yes' THEN 1 ELSE 0 END,
        [Impact] = @Impact,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE AssumptionConstraintId = @AssumptionConstraintId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.AssumptionConstraint WHERE AssumptionConstraintId = @AssumptionConstraintId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:AssumptionConstraint not found', 1;
        THROW 50002, N'CONFLICT:AssumptionConstraint was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @RowProjectId, N'Update', N'app.AssumptionConstraint', CAST(@AssumptionConstraintId AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(COALESCE(@Description, @Type))), 255), N''),
            @Before,
            (SELECT AssumptionConstraintId, [ProjectId], [Type], [Description], [Validated], [IsValidated], [Impact], [MitigationPlan]
             FROM app.AssumptionConstraint WHERE AssumptionConstraintId = @AssumptionConstraintId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'assumption-constraint', @EntityId = @AssumptionConstraintId;

    COMMIT;

    SELECT AssumptionConstraintId,
           [ProjectId],
           [Type],
           [Description],
           [Validated],
           [Impact],
           [MitigationPlan],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.AssumptionConstraint
    WHERE AssumptionConstraintId = @AssumptionConstraintId;
END;
GO
