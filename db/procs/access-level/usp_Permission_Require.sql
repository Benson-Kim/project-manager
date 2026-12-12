-- usp_Permission_Require — the single read/write check of ADR-0021 + ADR-0024:
-- the actor's access level in the project, adjusted by their per-project permission overrides.
--   * Deny-first read rule: when @Permission names an overridable section and the actor
--     has Verb = 'read', Allowed = 0 on that section, EVERY verb (read, create, update, delete) on
--     that section is refused with 50003 FORBIDDEN_ROW — even if a stale write grant exists.
--   * For write verbs (create/update/delete), Allowed = 1 passes even below @MinLevel and
--     Allowed = 0 fails with FORBIDDEN_ROW. For 'read', Allowed = 1 never skips @MinLevel.
--   * Otherwise — no permission (charter/team), project-less record, Admin, non-member, or no
--     override — dbo.usp_AccessLevel_Require compares @Level with @MinLevel.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Permission_Require
    @Level       NVARCHAR(20),
    @MinLevel    NVARCHAR(20),
    @ProjectId   INT,
    @ActorUserId INT,
    @ActorRole   NVARCHAR(50),
    @Permission  NVARCHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF @Permission IS NOT NULL AND @ProjectId IS NOT NULL AND @Level IS NOT NULL
       AND ISNULL(@ActorRole, N'') <> N'Admin'
    BEGIN
        DECLARE @Colon INT = CHARINDEX(N':', @Permission);
        IF @Colon > 1
        BEGIN
            DECLARE @Mod  NVARCHAR(50) = LEFT(@Permission, @Colon - 1);
            DECLARE @Verb NVARCHAR(10) = SUBSTRING(@Permission, @Colon + 1, 10);

            IF EXISTS (
                SELECT 1 FROM app.ProjectPermissionOverride o
                WHERE o.ProjectId = @ProjectId
                  AND o.UserId = @ActorUserId
                  AND o.[Module] = @Mod
                  AND o.Verb = N'read'
                  AND o.Allowed = 0
            )
                THROW 50003, N'FORBIDDEN_ROW:Your permissions in this project don''t allow this', 1;

            IF @Verb <> N'read'
            BEGIN
                DECLARE @Allowed BIT;
                SELECT @Allowed = o.Allowed
                FROM app.ProjectPermissionOverride o
                WHERE o.ProjectId = @ProjectId
                  AND o.UserId = @ActorUserId
                  AND o.[Module] = @Mod
                  AND o.Verb = @Verb;

                IF @Allowed = 1 RETURN;
                IF @Allowed = 0
                    THROW 50003, N'FORBIDDEN_ROW:Your permissions in this project don''t allow this', 1;
            END;
        END;
    END;

    EXEC dbo.usp_AccessLevel_Require @Level = @Level, @MinLevel = @MinLevel;
END;
GO
