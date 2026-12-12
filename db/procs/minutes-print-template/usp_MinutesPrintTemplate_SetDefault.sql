-- usp_MinutesPrintTemplate_SetDefault — make a saved minutes print template the default of its
-- scope, or stop it being the default (@IsDefault = 0) (ADR-0092). A scope (the owner's personal
-- templates, or one project's shared ones) keeps at most one default: making one the default clears
-- the others in the same transaction, and a filtered unique index backs it.
-- Who may: internal.usp_MinutesPrintTemplate_AssertWrite, with rowversion concurrency. Audited.
-- Answers with the row (as usp_MinutesPrintTemplate_List).
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_MinutesPrintTemplate_SetDefault
    @ActorUserId            INT,
    @MinutesPrintTemplateId INT,
    @RowVer                 BIGINT,
    @IsDefault              BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @IsDefault = ISNULL(@IsDefault, 1);

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @ProjectId INT, @OwnerUserId INT, @Name NVARCHAR(120);
    EXEC internal.usp_MinutesPrintTemplate_AssertWrite
         @ActorUserId = @ActorUserId, @MinutesPrintTemplateId = @MinutesPrintTemplateId,
         @RowVer = @RowVer, @ProjectId = @ProjectId OUTPUT, @OwnerUserId = @OwnerUserId OUTPUT,
         @Name = @Name OUTPUT;

    DECLARE @Previous INT =
        (SELECT TOP (1) MinutesPrintTemplateId
         FROM app.MinutesPrintTemplate WITH (UPDLOCK, HOLDLOCK)
         WHERE IsDefault = 1
           AND ((@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @OwnerUserId)
                OR ProjectId = @ProjectId));

    IF @IsDefault = 1
        UPDATE app.MinutesPrintTemplate
        SET IsDefault = 0, UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
        WHERE IsDefault = 1
          AND MinutesPrintTemplateId <> @MinutesPrintTemplateId
          AND ((@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @OwnerUserId)
               OR ProjectId = @ProjectId);

    UPDATE app.MinutesPrintTemplate
    SET IsDefault    = @IsDefault,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE MinutesPrintTemplateId = @MinutesPrintTemplateId
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This print template changed since you opened it. Reload and try again', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.MinutesPrintTemplate',
            CAST(@MinutesPrintTemplateId AS NVARCHAR(64)), @Name,
            (SELECT @Previous AS DefaultTemplateId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
            (SELECT CASE WHEN @IsDefault = 1 THEN @MinutesPrintTemplateId
                         WHEN @Previous = @MinutesPrintTemplateId THEN NULL
                         ELSE @Previous END AS DefaultTemplateId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

    SELECT v.MinutesPrintTemplateId,
           v.Name,
           v.OwnerUserId,
           v.ProjectId,
           v.ProjectName,
           v.LayoutJson,
           v.IsDefault,
           v.CanEdit,
           v.UpdatedAtUtc,
           v.RowVer
    FROM dbo.ufn_MinutesPrintTemplate_Visible(@ActorRole, @ActorUserId) AS v
    WHERE v.MinutesPrintTemplateId = @MinutesPrintTemplateId;
END;
GO
