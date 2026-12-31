-- usp_TodoAlert_AssertAccess — an alert follows its parent to-do's access rule (ADR-0021):
-- resolves the alert's TodoItemId and defers to dbo.usp_TodoItem_AssertAccess.
-- THROW 50001 NOT_FOUND when the alert is absent or deleted; 50003 FORBIDDEN_ROW otherwise.
-- Module: security-fixes (S1, docs/security/IDOR-getbyid-procs.md).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoAlert_AssertAccess
    @TodoAlertId INT,
    @ActorUserId INT,
    @MinLevel    NVARCHAR(20),
    @Permission  NVARCHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @TodoItemId INT;
    SELECT @TodoItemId = TodoItemId
    FROM app.TodoAlert
    WHERE TodoAlertId = @TodoAlertId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:TodoAlert not found', 1;

    DECLARE @Role NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @Role OUTPUT;
    IF EXISTS
       (SELECT 1 FROM app.TodoAlert AS a
        JOIN app.TodoItem AS t ON t.TodoItemId = a.TodoItemId
        CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@Role, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) AS acc
        WHERE a.TodoAlertId = @TodoAlertId
          -- Someone assigned sees only their own; others their own and the shared one.
          AND NOT (ISNULL(a.RecipientUserId, a.CreatedBy) = @ActorUserId
                   OR (acc.IsAssigneeOnly = 0
                       AND (a.RecipientUserId IS NULL OR a.RecipientUserId = t.CreatedBy))))
        THROW 50001, N'NOT_FOUND:TodoAlert not found', 1;

    EXEC dbo.usp_TodoItem_AssertAccess
        @TodoItemId = @TodoItemId, @ActorUserId = @ActorUserId, @MinLevel = @MinLevel,
        @Permission = @Permission;
END;
GO
