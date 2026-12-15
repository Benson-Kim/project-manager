-- usp_Project_AddCreator — make the person who just made a project its Manager, so they can open
-- it (ADR-0021): a non-Admin creator joins the team with the title 'Project manager' (locked in the
-- managed title list, ADR-0024) and access Manager, audited. An Admin already sees every project
-- and is not added. Shared by usp_Project_Create and usp_Project_Clone.
-- Internal: runs inside the creating proc's transaction, right after the project row is written;
-- it refuses to run outside one. THROW 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Project_AddCreator
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:A project is created inside its own save', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @ActorRole = N'Admin'
        RETURN;

    INSERT INTO app.ProjectAssignee ([ProjectId], [Role], [PersonName], [UserId], [AccessLevel], CreatedBy)
    SELECT @ProjectId, N'Project manager', u.DisplayName, u.UserId, N'Manager', @ActorUserId
    FROM auth.[User] u WHERE u.UserId = @ActorUserId;
    DECLARE @AssigneeId INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    SELECT @ActorUserId, @ProjectId, N'Create', N'app.ProjectAssignee', CAST(@AssigneeId AS NVARCHAR(64)),
           NULLIF(LEFT(LTRIM(RTRIM(u.DisplayName)), 255), N''),
           (SELECT ProjectAssigneeId, [ProjectId], [Role], [PersonName], [UserId], [AccessLevel]
            FROM app.ProjectAssignee WHERE ProjectAssigneeId = @AssigneeId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM auth.[User] u WHERE u.UserId = @ActorUserId;
END;
GO
