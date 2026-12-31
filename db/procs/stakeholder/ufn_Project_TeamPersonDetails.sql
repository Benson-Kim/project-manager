-- ufn_Project_TeamPersonDetails — what a stakeholder row may take from a team member, as the
-- acting user may see it: the email is the directory's (dbo.ufn_Person_Directory), so a reader who
-- may not see an address cannot copy it into the register.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Project_TeamPersonDetails
(
    @ProjectId   INT,
    @PersonId    INT,
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT
)
RETURNS TABLE
AS
RETURN
    SELECT TOP (1)
           t.PersonId,
           LEFT(CASE WHEN n.Space = 0 THEN n.Name ELSE LEFT(n.Name, n.Space - 1) END, 255) AS FirstName,
           CASE WHEN n.Space > 0 THEN NULLIF(LTRIM(SUBSTRING(n.Name, n.Space + 1, 200)), N'') END AS LastName,
           LEFT(d.Email, 255) AS Email,
           d.Department,
           d.RoleTitle
    FROM dbo.ufn_Project_TeamPeople(@ProjectId) AS t
    CROSS APPLY (SELECT LTRIM(RTRIM(t.DisplayName)) AS Name,
                        CHARINDEX(N' ', LTRIM(RTRIM(t.DisplayName))) AS Space) AS n
    LEFT JOIN dbo.ufn_Person_Directory(@ActorRole, @ActorUserId) AS d ON d.PersonId = t.PersonId
    WHERE t.PersonId = @PersonId;
GO
