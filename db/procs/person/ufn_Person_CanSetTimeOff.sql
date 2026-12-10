-- ADR-0085 §2.3: who may set or remove a person's time off, and read its note.
--   an Admin: anyone's; the person's own account: their own; a Manager on a project the person
--   is on (an assignee row for their account or by their exact name, or a live to-do of that
--   project assigned to them): that person's.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Person_CanSetTimeOff
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT,
    @PersonId    INT
)
RETURNS TABLE
AS
RETURN
    SELECT CanSet = CAST(CASE
        WHEN @ActorRole = N'Admin' THEN 1
        WHEN EXISTS (SELECT 1 FROM app.Person p
                     WHERE p.PersonId = @PersonId AND p.UserId = @ActorUserId) THEN 1
        WHEN EXISTS (
            SELECT 1
            FROM app.Person p
            JOIN app.ProjectAssignee mine
              ON mine.UserId = @ActorUserId AND mine.IsDeleted = 0 AND mine.AccessLevel = N'Manager'
            WHERE p.PersonId = @PersonId AND p.IsDeleted = 0
              AND (EXISTS (SELECT 1 FROM app.ProjectAssignee theirs
                           WHERE theirs.ProjectId = mine.ProjectId AND theirs.IsDeleted = 0
                             AND (theirs.UserId = p.UserId OR theirs.PersonName = p.DisplayName))
                   OR EXISTS (SELECT 1 FROM app.TodoItem t
                              WHERE t.ProjectId = mine.ProjectId AND t.IsDeleted = 0
                                AND t.AssigneePersonId = p.PersonId))) THEN 1
        ELSE 0 END AS BIT);
GO
