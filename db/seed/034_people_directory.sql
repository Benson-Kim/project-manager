-- Seed: the people directory catches up with accounts and records that came after migration 133
-- (ADR-0083). Seeds run after the migrations and the procs, so this covers the accounts and
-- project members the other seeds insert on a new database, and any row written before the
-- writers kept the assignment index.
--   * every live account has its person (the email kept only when no other account or person
--     holds it);
--   * a project member that names an account points at that account's person (a day away keeps
--     the account: migration 114 holds own days and a person's days apart);
--   * every live record that names someone in the directory has its assignment row, read from
--     dbo.ufn_Assignment_Source, the same answer the writers keep.
-- Nothing that already exists is changed. Idempotent.
USE ProjectManager;
GO
INSERT INTO app.Person (DisplayName, Email, UserId, IsActive, CreatedBy)
SELECT LEFT(COALESCE(NULLIF(LTRIM(RTRIM(u.DisplayName)), N''), u.Username), 200),
       CASE WHEN (SELECT COUNT(*) FROM auth.[User] AS o
                  WHERE o.IsDeleted = 0 AND LTRIM(RTRIM(o.Email)) = LTRIM(RTRIM(u.Email))) = 1
                 AND NOT EXISTS (SELECT 1 FROM app.Person AS e
                                 WHERE e.IsDeleted = 0 AND e.Email = LTRIM(RTRIM(u.Email)))
            THEN NULLIF(LTRIM(RTRIM(u.Email)), N'') END,
       u.UserId,
       u.IsActive,
       u.UserId
FROM auth.[User] AS u
WHERE u.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Person AS p WHERE p.UserId = u.UserId AND p.IsDeleted = 0);
GO

UPDATE pa
SET PersonId = p.PersonId
FROM app.ProjectAssignee AS pa
JOIN app.Person AS p ON p.UserId = pa.UserId AND p.IsDeleted = 0
WHERE pa.PersonId IS NULL AND pa.UserId IS NOT NULL;
GO

INSERT INTO app.Assignment (PersonId, ProjectId, EntityName, EntityId, WorkTitle, DueDate, [Status],
                            EffortHours, AllocationPct, CreatedBy)
SELECT s.PersonId,
       MAX(s.ProjectId),
       s.EntityName,
       s.EntityId,
       COALESCE(NULLIF(LTRIM(RTRIM(MAX(s.WorkTitle))), N''),
                CONCAT(SUBSTRING(s.EntityName, 5, 100), N' #', s.EntityId)),
       MAX(s.DueDate),
       MAX(s.[Status]),
       SUM(s.EffortHours),
       MAX(s.AllocationPct),
       0
FROM dbo.ufn_Assignment_Source(NULL, NULL, NULL) AS s
JOIN app.Person AS p ON p.PersonId = s.PersonId AND p.IsDeleted = 0
WHERE NOT EXISTS (SELECT 1 FROM app.Assignment AS a
                  WHERE a.EntityName = s.EntityName AND a.EntityId = s.EntityId
                    AND a.PersonId = s.PersonId AND a.IsDeleted = 0)
GROUP BY s.PersonId, s.EntityName, s.EntityId;
GO
