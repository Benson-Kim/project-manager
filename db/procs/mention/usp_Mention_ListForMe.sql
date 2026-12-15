-- usp_Mention_ListForMe — where the signed-in person has been named (migration 106): the answer to
-- "show me where I am needed".
-- Who "I" am: the person linked to the actor's account (app.Person.UserId, ADR-0083). A mention
--   names a stakeholder row, and a stakeholder row belongs to a person, so the join is by key and
--   never by email: a shared mailbox no longer makes two people read each other's mentions, and
--   a stakeholder with no email is still found by the person who is them.
-- THREE things must hold for a row to be returned, and all are checked here rather than trusted:
--   * the mention names a stakeholder who is this person, and
--   * this user can still open that mention's project (ufn_AccessLevel_Resolve, ADR-0021), with
--     no per-person denial of the meetings section, and
--   * an external member never sees a mention from an Internal meeting.
--   So losing access to a project takes its mentions out of the list, and a mention never shows
--   anybody a project they cannot see.
-- Newest first, at most @Take rows (1..200, default 50).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Mention_ListForMe
    @ActorUserId INT,
    @Take        INT = 50
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @Take = CASE WHEN @Take IS NULL OR @Take < 1 THEN 50
                     WHEN @Take > 200 THEN 200 ELSE @Take END;

    SELECT TOP (@Take)
           m.MentionId,
           m.[ProjectId],
           p.[ProjectName],
           m.[EntityName],
           m.[EntityId],
           m.[MeetingId],
           mt.Subject AS MeetingSubject,
           m.CreatedAtUtc
    FROM app.Mention AS m
    JOIN app.Stakeholder AS s ON s.StakeholderId = m.StakeholderId AND s.IsDeleted = 0
    JOIN app.Person AS pe ON pe.PersonId = s.PersonId AND pe.UserId = @ActorUserId AND pe.IsDeleted = 0
    JOIN app.Project AS p ON p.ProjectId = m.[ProjectId] AND p.IsDeleted = 0
    LEFT JOIN app.Meeting AS mt ON mt.MeetingId = m.[MeetingId] AND mt.IsDeleted = 0
    LEFT JOIN app.Meeting AS mtVis ON mtVis.MeetingId = m.[MeetingId]
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, m.[ProjectId], 0) AS a
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, m.[ProjectId], N'meetings') AS cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, m.[ProjectId], mtVis.VisibilityScope) AS vis
    WHERE m.IsDeleted = 0 AND a.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND vis.CanSee = 1
    ORDER BY m.CreatedAtUtc DESC, m.MentionId DESC;
END;
GO
