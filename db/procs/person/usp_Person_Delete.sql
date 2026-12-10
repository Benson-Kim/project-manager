-- ADR-0085 §2.1: remove someone added by mistake. Their to-dos keep the typed name and lose the
-- link; their time off goes with them. An account's person cannot be removed here.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_Delete
    @PersonId    INT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @UserId INT, @CreatedBy INT;
    SELECT @UserId = UserId, @CreatedBy = CreatedBy
    FROM app.Person WHERE PersonId = @PersonId AND IsDeleted = 0;
    IF @CreatedBy IS NULL
        THROW 50001, N'NOT_FOUND:That person is no longer in the list', 1;
    IF @UserId IS NOT NULL
        THROW 50003, N'FORBIDDEN_ROW:This person has an account; deactivate them under Users', 1;
    IF @ActorRole <> N'Admin' AND @CreatedBy <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:Only an administrator or whoever added them can remove them', 1;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) = (SELECT PersonId, DisplayName, Email, IsActive
                                     FROM app.Person WHERE PersonId = @PersonId
                                     FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    UPDATE app.Person
    SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId,
        UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    WHERE PersonId = @PersonId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONCURRENCY:This person changed in another window. Open them again', 1;
    END;

    UPDATE app.TodoItem SET AssigneePersonId = NULL WHERE AssigneePersonId = @PersonId;

    UPDATE app.NonWorkingDay
    SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
    WHERE PersonId = @PersonId AND IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.Person', CAST(@PersonId AS NVARCHAR(64)), @Before);

    COMMIT;

    SELECT @PersonId AS PersonId;
END;
GO
