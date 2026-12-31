-- usp_Stakeholder_EnsureForMember — the stakeholder row of a team member, made when they are first
-- picked. Anyone who may change the project's records (Contributor) may do this for someone on its
-- team, and for nobody else: a person who is not on the team is NOT_FOUND 50001, the same as a
-- person who does not exist. The person is never created here; the row takes only what the
-- actor may see of them (dbo.ufn_Project_TeamPersonDetails). Audits in-transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Stakeholder_EnsureForMember
    @ProjectId   INT,
    @PersonId    INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'stakeholders:read', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @First NVARCHAR(255), @Last NVARCHAR(255), @Email NVARCHAR(255);
    SELECT @First = FirstName, @Last = LastName, @Email = Email
    FROM dbo.ufn_Project_TeamPersonDetails(@ProjectId, @PersonId, @ActorRole, @ActorUserId);
    IF @First IS NULL
        THROW 50001, N'NOT_FOUND:That person is not on the project team', 1;

    DECLARE @Id INT =
        (SELECT StakeholderId FROM app.Stakeholder WITH (UPDLOCK, HOLDLOCK)
         WHERE ProjectId = @ProjectId AND PersonId = @PersonId AND IsDeleted = 0);

    IF @Id IS NULL
    BEGIN
        INSERT INTO app.Stakeholder (ProjectId, FirstName, LastName, EmailAddress, PersonId, CreatedBy)
        VALUES (@ProjectId, @First, @Last, @Email, @PersonId, @ActorUserId);
        SET @Id = SCOPE_IDENTITY();

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, @ProjectId, N'Create', N'app.Stakeholder', CAST(@Id AS NVARCHAR(64)),
                LEFT(CONCAT_WS(N' ', @First, @Last), 255),
                (SELECT StakeholderId, ProjectId, FirstName, LastName, EmailAddress, PersonId
                 FROM app.Stakeholder WHERE StakeholderId = @Id
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END;

    COMMIT;

    SELECT StakeholderId, FirstName, LastName FROM app.Stakeholder WHERE StakeholderId = @Id;
END;
GO
