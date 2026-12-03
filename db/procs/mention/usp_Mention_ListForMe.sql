-- usp_Mention_ListForMe — where the signed-in person has been named (migration 106): the answer to
-- "show me where I am needed".
-- Who "I" am: a stakeholder row is the same person as a user when their email addresses match.
--   That is the only link the schema carries, so it is the one used here; a stakeholder with no
--   email, and a user with none, match nobody. Matching is the database's own collation, which is
--   case-insensitive.
-- TWO things must hold for a row to be returned, and both are checked here rather than trusted:
--   * the mention names a stakeholder who is this user, and
--   * this user can still open that mention's project (ufn_AccessLevel_Resolve, ADR-0021).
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

    DECLARE @Email NVARCHAR(255) =
        (SELECT NULLIF(TRIM(u.Email), N'') FROM auth.[User] AS u WHERE u.UserId = @ActorUserId);

    IF @Email IS NULL
    BEGIN
        SELECT TOP (0) CAST(NULL AS INT) AS MentionId, CAST(NULL AS INT) AS ProjectId,
               CAST(NULL AS NVARCHAR(200)) AS ProjectName, CAST(NULL AS NVARCHAR(100)) AS EntityName,
               CAST(NULL AS INT) AS EntityId, CAST(NULL AS INT) AS MeetingId,
               CAST(NULL AS NVARCHAR(500)) AS MeetingSubject, CAST(NULL AS DATETIME2) AS CreatedAtUtc;
        RETURN;
    END;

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
    JOIN app.Stakeholder AS s
      ON s.StakeholderId = m.StakeholderId AND s.IsDeleted = 0
     AND NULLIF(TRIM(s.EmailAddress), N'') = @Email
    JOIN app.Project AS p ON p.ProjectId = m.[ProjectId] AND p.IsDeleted = 0
    LEFT JOIN app.Meeting AS mt ON mt.MeetingId = m.[MeetingId] AND mt.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, m.[ProjectId], 0) AS a
    WHERE m.IsDeleted = 0 AND a.AccessLevel IS NOT NULL
    ORDER BY m.CreatedAtUtc DESC, m.MentionId DESC;
END;
GO
