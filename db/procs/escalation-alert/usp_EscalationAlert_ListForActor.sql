-- usp_EscalationAlert_ListForActor — the escalation alerts raised to the actor (ADR-0091), newest
-- first; dismissed ones only with @IncludeDismissed = 1. Every row is checked again as it is read:
-- the project is live, the actor still reaches it, reads the record's section and sees its
-- visibility, and the record still exists. Own alerts only. Read only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_EscalationAlert_ListForActor
    @ActorUserId      INT,
    @IncludeDismissed BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT a.EscalationAlertId,
           a.ProjectId,
           p.ProjectName,
           r.RuleKind,
           a.EntityName,
           a.EntityId,
           a.Title,
           a.RaisedAtUtc,
           a.DismissedAtUtc
    FROM app.EscalationAlert AS a
    JOIN app.EscalationRule AS r ON r.EscalationRuleId = a.EscalationRuleId
    JOIN app.Project AS p ON p.ProjectId = a.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, a.ProjectId, 0) AS acc
    CROSS APPLY dbo.ufn_EscalationAlert_Subject(a.EntityName, a.EntityId) AS subj
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, a.ProjectId, subj.Module) AS cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, a.ProjectId, subj.VisibilityScope) AS vis
    WHERE a.RecipientUserId = @ActorUserId
      AND (ISNULL(@IncludeDismissed, 0) = 1 OR a.DismissedAtUtc IS NULL)
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND vis.CanSee = 1
    ORDER BY a.RaisedAtUtc DESC, a.EscalationAlertId DESC;
END;
GO
