-- usp_RecycleBin_List — Manager-gated paged listing of soft-deleted project entities.
-- Enforces Manager access on @ProjectId (overrides never widen Recycle Bin access) and refuses
-- deleted/missing projects with 50001 NOT_FOUND. Surfaces parent deletion state and potential
-- unique/name/chair/active-sprint collisions so managers can preview restore outcomes.
-- An external member never sees an Internal item, nor anything inside an Internal meeting or note
-- (dbo.ufn_Visibility_CanSee, ADR-0083), here or in usp_RecycleBin_Restore.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RecycleBin_List
    @ProjectId   INT,
    @ActorUserId INT,
    @EntityName  NVARCHAR(128) = NULL,
    @Search      NVARCHAR(100) = NULL,
    @Page        INT           = 1,
    @PageSize    INT           = 25
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @Page = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;

    SET @EntityName = NULLIF(LTRIM(RTRIM(@EntityName)), N'');
    IF @EntityName IS NOT NULL AND @EntityName NOT LIKE N'app.%'
        SET @EntityName = N'app.' + @EntityName;

    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Escaped NVARCHAR(200) = CASE WHEN @Search IS NOT NULL THEN REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[') END;

    WITH items AS (
        -- 1. KeyDeliverable
        SELECT CAST(N'app.KeyDeliverable' AS NVARCHAR(128)) AS EntityName,
               kd.KeyDeliverableId AS EntityId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(kd.KeyRequirement)), 255), N''),
                             N'Key Deliverable #' + CAST(kd.KeyDeliverableId AS NVARCHAR(16))) AS NVARCHAR(255)) AS DisplayName,
               CAST(CASE WHEN kd.ParentKeyDeliverableId IS NOT NULL AND p.IsDeleted = 1 THEN 1 ELSE 0 END AS BIT) AS ParentDeleted,
               CAST(LEFT(LTRIM(RTRIM(p.KeyRequirement)), 255) AS NVARCHAR(255)) AS ParentLabel,
               kd.DeletedAtUtc,
               kd.DeletedBy,
               CAST(NULL AS VARCHAR(16)) AS CollisionKind,
               CAST(NULL AS NVARCHAR(500)) AS CollisionDetail,
               CAST(NULL AS VARCHAR(80)) AS StoragePath,
               CAST(NULL AS BIGINT) AS SizeBytes
        FROM app.KeyDeliverable AS kd
        LEFT JOIN app.KeyDeliverable AS p ON p.KeyDeliverableId = kd.ParentKeyDeliverableId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, kd.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.KeyDeliverable')
          AND kd.ProjectId = @ProjectId AND kd.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 2. Requirement
        SELECT CAST(N'app.Requirement' AS NVARCHAR(128)),
               r.RequirementId,
               CAST(LEFT(CONCAT(r.RequirementType, N'-', r.Number, N' ', r.Requirement), 255) AS NVARCHAR(255)),
               CAST(CASE WHEN r.ParentRequirementId IS NOT NULL AND p.IsDeleted = 1 THEN 1 ELSE 0 END AS BIT),
               CAST(CASE WHEN p.RequirementId IS NOT NULL
                         THEN LEFT(CONCAT(p.RequirementType, N'-', p.Number, N' ', p.Requirement), 255)
                    END AS NVARCHAR(255)),
               r.DeletedAtUtc,
               r.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Requirement AS r
        LEFT JOIN app.Requirement AS p ON p.RequirementId = r.ParentRequirementId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Requirement')
          AND r.ProjectId = @ProjectId AND r.IsDeleted = 1

        UNION ALL

        -- 3. RiskIssue
        SELECT CAST(N'app.RiskIssue' AS NVARCHAR(128)),
               ri.RiskIssueId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ri.[Description])), 255), N''),
                             N'Risk/Issue #' + CAST(ri.RiskIssueId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               ri.DeletedAtUtc,
               ri.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.RiskIssue AS ri
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, ri.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.RiskIssue')
          AND ri.ProjectId = @ProjectId AND ri.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 4. Decision
        SELECT CAST(N'app.Decision' AS NVARCHAR(128)),
               d.DecisionId,
               CAST(LEFT(CONCAT(N'DEC-', RIGHT(N'000' + CAST(d.DecisionNumber AS NVARCHAR(10)), 3), N' ', d.Title), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               d.DeletedAtUtc,
               d.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Decision AS d
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Decision')
          AND d.ProjectId = @ProjectId AND d.IsDeleted = 1

        UNION ALL

        -- 5. Objective
        SELECT CAST(N'app.Objective' AS NVARCHAR(128)),
               o.ObjectiveId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(o.ObjectiveText, N''), o.QMeasurable))), 255), N''),
                             N'Objective #' + CAST(o.ObjectiveId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               o.DeletedAtUtc,
               o.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Objective AS o
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Objective')
          AND o.ProjectId = @ProjectId AND o.IsDeleted = 1

        UNION ALL

        -- 6. AssumptionConstraint
        SELECT CAST(N'app.AssumptionConstraint' AS NVARCHAR(128)),
               ac.AssumptionConstraintId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ac.[Description])), 255), N''),
                             N'Assumption/Constraint #' + CAST(ac.AssumptionConstraintId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               ac.DeletedAtUtc,
               ac.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.AssumptionConstraint AS ac
        WHERE (@EntityName IS NULL OR @EntityName = N'app.AssumptionConstraint')
          AND ac.ProjectId = @ProjectId AND ac.IsDeleted = 1

        UNION ALL

        -- 7. Stakeholder
        SELECT CAST(N'app.Stakeholder' AS NVARCHAR(128)),
               st.StakeholderId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(CONCAT(st.FirstName, N' ', ISNULL(st.LastName, N'')))), 255), N''),
                             N'Stakeholder #' + CAST(st.StakeholderId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               st.DeletedAtUtc,
               st.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Stakeholder AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.StakeholderId <> st.StakeholderId
                                 AND LTRIM(RTRIM(CONCAT(l.FirstName, N' ', ISNULL(l.LastName, N'')))) =
                                     LTRIM(RTRIM(CONCAT(st.FirstName, N' ', ISNULL(st.LastName, N''))))
                           ) THEN 'name'
                         WHEN st.EmailAddress IS NOT NULL AND LTRIM(RTRIM(st.EmailAddress)) <> N''
                          AND EXISTS (
                               SELECT 1 FROM app.Stakeholder AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.StakeholderId <> st.StakeholderId
                                 AND l.EmailAddress IS NOT NULL
                                 AND LOWER(LTRIM(RTRIM(l.EmailAddress))) = LOWER(LTRIM(RTRIM(st.EmailAddress)))
                           ) THEN 'unique'
                    END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Stakeholder AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.StakeholderId <> st.StakeholderId
                                 AND LTRIM(RTRIM(CONCAT(l.FirstName, N' ', ISNULL(l.LastName, N'')))) =
                                     LTRIM(RTRIM(CONCAT(st.FirstName, N' ', ISNULL(st.LastName, N''))))
                           ) THEN N'An active stakeholder already has this name'
                         WHEN st.EmailAddress IS NOT NULL AND LTRIM(RTRIM(st.EmailAddress)) <> N''
                          AND EXISTS (
                               SELECT 1 FROM app.Stakeholder AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.StakeholderId <> st.StakeholderId
                                 AND l.EmailAddress IS NOT NULL
                                 AND LOWER(LTRIM(RTRIM(l.EmailAddress))) = LOWER(LTRIM(RTRIM(st.EmailAddress)))
                           ) THEN N'An active stakeholder already uses this email address'
                    END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Stakeholder AS st
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Stakeholder')
          AND st.ProjectId = @ProjectId AND st.IsDeleted = 1

        UNION ALL

        -- 8. ResponsibilityMatrix (no DeletedAtUtc/DeletedBy columns on table; uses UpdatedAtUtc/UpdatedBy)
        SELECT CAST(N'app.ResponsibilityMatrix' AS NVARCHAR(128)),
               rm.ResponsibilityMatrixId,
               CAST(LEFT(rm.[Name], 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               rm.UpdatedAtUtc,
               rm.UpdatedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.ResponsibilityMatrix AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.ResponsibilityMatrixId <> rm.ResponsibilityMatrixId
                                 AND l.[Name] = rm.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.ResponsibilityMatrix AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.ResponsibilityMatrixId <> rm.ResponsibilityMatrixId
                                 AND l.[Name] = rm.[Name]
                           ) THEN N'An active matrix already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.ResponsibilityMatrix AS rm
        WHERE (@EntityName IS NULL OR @EntityName = N'app.ResponsibilityMatrix')
          AND rm.ProjectId = @ProjectId AND rm.IsDeleted = 1

        UNION ALL

        -- 9. Supplier
        SELECT CAST(N'app.Supplier' AS NVARCHAR(128)),
               sup.SupplierId,
               CAST(LEFT(sup.SupplierName, 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               sup.DeletedAtUtc,
               sup.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Supplier AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.SupplierId <> sup.SupplierId
                                 AND l.SupplierName = sup.SupplierName
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Supplier AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.SupplierId <> sup.SupplierId
                                 AND l.SupplierName = sup.SupplierName
                           ) THEN N'An active supplier already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Supplier AS sup
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Supplier')
          AND sup.ProjectId = @ProjectId AND sup.IsDeleted = 1

        UNION ALL

        -- 10. Keyword
        SELECT CAST(N'app.Keyword' AS NVARCHAR(128)),
               kw.KeywordId,
               CAST(LEFT(kw.[Keyword], 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               kw.DeletedAtUtc,
               kw.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Keyword AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.KeywordId <> kw.KeywordId
                                 AND l.[Keyword] = kw.[Keyword]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Keyword AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.KeywordId <> kw.KeywordId
                                 AND l.[Keyword] = kw.[Keyword]
                           ) THEN N'An active keyword already has this term' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Keyword AS kw
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Keyword')
          AND kw.ProjectId = @ProjectId AND kw.IsDeleted = 1

        UNION ALL

        -- 11. QuestionAnswer
        SELECT CAST(N'app.QuestionAnswer' AS NVARCHAR(128)),
               qa.QuestionAnswerId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(qa.Question)), 255), N''),
                             N'Q&A #' + CAST(qa.QuestionAnswerId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               qa.DeletedAtUtc,
               qa.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.QuestionAnswer AS qa
        WHERE (@EntityName IS NULL OR @EntityName = N'app.QuestionAnswer')
          AND qa.ProjectId = @ProjectId AND qa.IsDeleted = 1

        UNION ALL

        -- 12. ParkingLotItem
        SELECT CAST(N'app.ParkingLotItem' AS NVARCHAR(128)),
               pl.ParkingLotItemId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(pl.ParkingLotItem)), 255), N''),
                             N'Parking Lot #' + CAST(pl.ParkingLotItemId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               pl.DeletedAtUtc,
               pl.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.ParkingLotItem AS pl
        WHERE (@EntityName IS NULL OR @EntityName = N'app.ParkingLotItem')
          AND pl.ProjectId = @ProjectId AND pl.IsDeleted = 1

        UNION ALL

        -- 13. DailyActivity
        SELECT CAST(N'app.DailyActivity' AS NVARCHAR(128)),
               da.DailyActivityId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(da.Task, N''), da.MyActivity))), 255), N''),
                             N'Activity #' + CAST(da.DailyActivityId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               da.DeletedAtUtc,
               da.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.DailyActivity AS da
        WHERE (@EntityName IS NULL OR @EntityName = N'app.DailyActivity')
          AND da.ProjectId = @ProjectId AND da.IsDeleted = 1

        UNION ALL

        -- 14. TodoItem
        SELECT CAST(N'app.TodoItem' AS NVARCHAR(128)),
               ti.TodoItemId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ti.TodoItem)), 255), N''),
                             N'To-do #' + CAST(ti.TodoItemId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               ti.DeletedAtUtc,
               ti.DeletedBy,
               CAST(CASE WHEN ti.BoardCardId IS NOT NULL AND EXISTS (
                               SELECT 1 FROM app.TodoItem AS l
                               WHERE l.BoardCardId = ti.BoardCardId AND l.IsDeleted = 0
                                 AND l.TodoItemId <> ti.TodoItemId
                           ) THEN 'unique' END AS VARCHAR(16)),
               CAST(CASE WHEN ti.BoardCardId IS NOT NULL AND EXISTS (
                               SELECT 1 FROM app.TodoItem AS l
                               WHERE l.BoardCardId = ti.BoardCardId AND l.IsDeleted = 0
                                 AND l.TodoItemId <> ti.TodoItemId
                           ) THEN N'Another active to-do is already linked to this board card' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.TodoItem AS ti
        WHERE (@EntityName IS NULL OR @EntityName = N'app.TodoItem')
          AND ti.ProjectId = @ProjectId AND ti.IsDeleted = 1

        UNION ALL

        -- 15. Meeting
        SELECT CAST(N'app.Meeting' AS NVARCHAR(128)),
               m.MeetingId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(m.[Subject])), 255), N''),
                             N'Meeting #' + CAST(m.MeetingId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               m.DeletedAtUtc,
               m.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Meeting AS m
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, m.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Meeting')
          AND m.ProjectId = @ProjectId AND m.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 16. MeetingActionItem
        SELECT CAST(N'app.MeetingActionItem' AS NVARCHAR(128)),
               mai.MeetingActionItemId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(mai.[Action])), 255), N''),
                             N'Action Item #' + CAST(mai.MeetingActionItemId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(CASE WHEN m.IsDeleted = 1
                           OR (mai.AgendaItemId IS NOT NULL AND ag.IsDeleted = 1)
                           OR (mai.DiscussionPointId IS NOT NULL AND dp.IsDeleted = 1)
                         THEN 1 ELSE 0 END AS BIT),
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ag.AgendaItem)), 255), N''),
                             LEFT(LTRIM(RTRIM(m.[Subject])), 255)) AS NVARCHAR(255)),
               mai.DeletedAtUtc,
               mai.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.MeetingActionItem AS mai
        LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
        LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
        LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
        JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId)
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, m.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.MeetingActionItem')
          AND m.ProjectId = @ProjectId AND mai.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 17. MeetingAgendaItem
        SELECT CAST(N'app.MeetingAgendaItem' AS NVARCHAR(128)),
               ag.MeetingAgendaItemId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ag.AgendaItem)), 255), N''),
                             N'Agenda Item #' + CAST(ag.MeetingAgendaItemId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(m.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(m.[Subject])), 255) AS NVARCHAR(255)),
               ag.DeletedAtUtc,
               ag.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.MeetingAgendaItem AS ag
        JOIN app.Meeting AS m ON m.MeetingId = ag.MeetingId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, m.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.MeetingAgendaItem')
          AND m.ProjectId = @ProjectId AND ag.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 18. MeetingDiscussionPoint
        SELECT CAST(N'app.MeetingDiscussionPoint' AS NVARCHAR(128)),
               dp.MeetingDiscussionPointId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(dp.DiscussionPoint)), 255), N''),
                             N'Discussion Point #' + CAST(dp.MeetingDiscussionPointId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(CASE WHEN m.IsDeleted = 1 OR ag.IsDeleted = 1 THEN 1 ELSE 0 END AS BIT),
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ag.AgendaItem)), 255), N''),
                             LEFT(LTRIM(RTRIM(m.[Subject])), 255)) AS NVARCHAR(255)),
               dp.DeletedAtUtc,
               dp.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.MeetingDiscussionPoint AS dp
        JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = dp.AgendaItemId
        JOIN app.Meeting AS m ON m.MeetingId = ag.MeetingId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, m.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.MeetingDiscussionPoint')
          AND m.ProjectId = @ProjectId AND dp.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 19. MeetingActionFollowUp
        SELECT CAST(N'app.MeetingActionFollowUp' AS NVARCHAR(128)),
               fu.MeetingActionFollowUpId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(fu.FollowUp)), 255), N''),
                             N'Follow-up #' + CAST(fu.MeetingActionFollowUpId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(CASE WHEN m.IsDeleted = 1 OR mai.IsDeleted = 1 THEN 1 ELSE 0 END AS BIT),
               CAST(LEFT(LTRIM(RTRIM(mai.[Action])), 255) AS NVARCHAR(255)),
               fu.DeletedAtUtc,
               fu.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.MeetingActionFollowUp AS fu
        JOIN app.MeetingActionItem AS mai ON mai.MeetingActionItemId = fu.MeetingActionItemId
        LEFT JOIN app.MeetingAgendaItem AS ag ON ag.MeetingAgendaItemId = mai.AgendaItemId
        LEFT JOIN app.MeetingDiscussionPoint AS dp ON dp.MeetingDiscussionPointId = mai.DiscussionPointId
        LEFT JOIN app.MeetingAgendaItem AS ag2 ON ag2.MeetingAgendaItemId = dp.AgendaItemId
        JOIN app.Meeting AS m ON m.MeetingId = COALESCE(mai.MeetingId, ag.MeetingId, ag2.MeetingId)
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, m.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.MeetingActionFollowUp')
          AND m.ProjectId = @ProjectId AND fu.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 20. MeetingParticipant
        SELECT CAST(N'app.MeetingParticipant' AS NVARCHAR(128)),
               mp.MeetingParticipantId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(CONCAT(s.FirstName, N' ', ISNULL(s.LastName, N'')))), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(mp.GuestName)), 255), N''),
                             N'Participant #' + CAST(mp.MeetingParticipantId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(CASE WHEN m.IsDeleted = 1 OR (mp.StakeholderId IS NOT NULL AND s.IsDeleted = 1) THEN 1 ELSE 0 END AS BIT),
               CAST(CASE WHEN mp.StakeholderId IS NOT NULL AND s.IsDeleted = 1
                         THEN LEFT(LTRIM(RTRIM(CONCAT(s.FirstName, N' ', ISNULL(s.LastName, N'')))), 255)
                         ELSE LEFT(LTRIM(RTRIM(m.[Subject])), 255)
                    END AS NVARCHAR(255)),
               mp.DeletedAtUtc,
               mp.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.MeetingParticipant AS l
                               WHERE l.MeetingId = mp.MeetingId AND l.IsDeleted = 0
                                 AND l.MeetingParticipantId <> mp.MeetingParticipantId
                                 AND ((mp.StakeholderId IS NOT NULL AND l.StakeholderId = mp.StakeholderId)
                                   OR (mp.GuestName IS NOT NULL AND l.GuestName = mp.GuestName))
                           ) THEN 'unique'
                         WHEN mp.IsChair = 1 AND EXISTS (
                               SELECT 1 FROM app.MeetingParticipant AS l
                               WHERE l.MeetingId = mp.MeetingId AND l.IsDeleted = 0
                                 AND l.IsChair = 1 AND l.MeetingParticipantId <> mp.MeetingParticipantId
                           ) THEN 'chair'
                    END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.MeetingParticipant AS l
                               WHERE l.MeetingId = mp.MeetingId AND l.IsDeleted = 0
                                 AND l.MeetingParticipantId <> mp.MeetingParticipantId
                                 AND ((mp.StakeholderId IS NOT NULL AND l.StakeholderId = mp.StakeholderId)
                                   OR (mp.GuestName IS NOT NULL AND l.GuestName = mp.GuestName))
                           ) THEN N'This person is already listed on the meeting'
                         WHEN mp.IsChair = 1 AND EXISTS (
                               SELECT 1 FROM app.MeetingParticipant AS l
                               WHERE l.MeetingId = mp.MeetingId AND l.IsDeleted = 0
                                 AND l.IsChair = 1 AND l.MeetingParticipantId <> mp.MeetingParticipantId
                           ) THEN N'Meeting already has a chair; restoring clears chair status'
                    END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.MeetingParticipant AS mp
        JOIN app.Meeting AS m ON m.MeetingId = mp.MeetingId
        LEFT JOIN app.Stakeholder AS s ON s.StakeholderId = mp.StakeholderId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, m.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.MeetingParticipant')
          AND m.ProjectId = @ProjectId AND mp.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 21. Note
        SELECT CAST(N'app.Note' AS NVARCHAR(128)),
               n.NoteId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(n.Title)), 255), N''),
                             N'Note #' + CAST(n.NoteId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(LEFT(LTRIM(RTRIM(nb.Title)), 255) AS NVARCHAR(255)),
               n.DeletedAtUtc,
               n.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Note AS n
        LEFT JOIN app.Notebook AS nb ON nb.NotebookId = n.NotebookId AND nb.IsDeleted = 0
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, n.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Note')
          AND n.ProjectId = @ProjectId AND n.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 22. NoteSection
        SELECT CAST(N'app.NoteSection' AS NVARCHAR(128)),
               ns.NoteSectionId,
               CAST(LEFT(LTRIM(RTRIM(ns.Title)), 255) AS NVARCHAR(255)),
               CAST(n.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(n.Title)), 255) AS NVARCHAR(255)),
               ns.DeletedAtUtc,
               ns.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.NoteSection AS l
                               WHERE l.NoteId = ns.NoteId AND l.IsDeleted = 0
                                 AND l.NoteSectionId <> ns.NoteSectionId
                                 AND l.Title = ns.Title
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.NoteSection AS l
                               WHERE l.NoteId = ns.NoteId AND l.IsDeleted = 0
                                 AND l.NoteSectionId <> ns.NoteSectionId
                                 AND l.Title = ns.Title
                           ) THEN N'An active section in this note already has this title' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.NoteSection AS ns
        JOIN app.Note AS n ON n.NoteId = ns.NoteId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, n.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.NoteSection')
          AND n.ProjectId = @ProjectId AND ns.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 23. NoteTab
        SELECT CAST(N'app.NoteTab' AS NVARCHAR(128)),
               nt.NoteTabId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(nt.Title)), 255), N''),
                             N'Page #' + CAST(nt.NoteTabId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(CASE WHEN n.IsDeleted = 1 OR (nt.NoteSectionId IS NOT NULL AND ns.IsDeleted = 1) THEN 1 ELSE 0 END AS BIT),
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(ns.Title)), 255), N''),
                             LEFT(LTRIM(RTRIM(n.Title)), 255)) AS NVARCHAR(255)),
               nt.DeletedAtUtc,
               nt.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.NoteTab AS nt
        JOIN app.Note AS n ON n.NoteId = nt.NoteId
        LEFT JOIN app.NoteSection AS ns ON ns.NoteSectionId = nt.NoteSectionId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, n.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.NoteTab')
          AND n.ProjectId = @ProjectId AND nt.IsDeleted = 1
          AND vis.CanSee = 1

        UNION ALL

        -- 24. Notebook
        SELECT CAST(N'app.Notebook' AS NVARCHAR(128)),
               nb.NotebookId,
               CAST(LEFT(LTRIM(RTRIM(nb.Title)), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               nb.DeletedAtUtc,
               nb.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Notebook AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.NotebookId <> nb.NotebookId
                                 AND l.Title = nb.Title
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Notebook AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.NotebookId <> nb.NotebookId
                                 AND l.Title = nb.Title
                           ) THEN N'An active notebook in this project already has this title' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Notebook AS nb
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Notebook')
          AND nb.ProjectId = @ProjectId AND nb.IsDeleted = 1

        UNION ALL

        -- 25. Board
        SELECT CAST(N'app.Board' AS NVARCHAR(128)),
               b.BoardId,
               CAST(LEFT(LTRIM(RTRIM(b.[Name])), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               b.DeletedAtUtc,
               b.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Board AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.BoardId <> b.BoardId
                                 AND l.[Name] = b.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Board AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.BoardId <> b.BoardId
                                 AND l.[Name] = b.[Name]
                           ) THEN N'An active board already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Board AS b
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Board')
          AND b.ProjectId = @ProjectId AND b.IsDeleted = 1

        UNION ALL

        -- 26. BoardColumn
        SELECT CAST(N'app.BoardColumn' AS NVARCHAR(128)),
               bc.BoardColumnId,
               CAST(LEFT(LTRIM(RTRIM(bc.[Name])), 255) AS NVARCHAR(255)),
               CAST(b.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(b.[Name])), 255) AS NVARCHAR(255)),
               bc.DeletedAtUtc,
               bc.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.BoardColumn AS l
                               WHERE l.BoardId = bc.BoardId AND l.IsDeleted = 0
                                 AND l.BoardColumnId <> bc.BoardColumnId
                                 AND l.[Name] = bc.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.BoardColumn AS l
                               WHERE l.BoardId = bc.BoardId AND l.IsDeleted = 0
                                 AND l.BoardColumnId <> bc.BoardColumnId
                                 AND l.[Name] = bc.[Name]
                           ) THEN N'An active column on this board already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.BoardColumn AS bc
        JOIN app.Board AS b ON b.BoardId = bc.BoardId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.BoardColumn')
          AND b.ProjectId = @ProjectId AND bc.IsDeleted = 1

        UNION ALL

        -- 27. BoardPhase
        SELECT CAST(N'app.BoardPhase' AS NVARCHAR(128)),
               bp.BoardPhaseId,
               CAST(LEFT(LTRIM(RTRIM(bp.[Name])), 255) AS NVARCHAR(255)),
               CAST(b.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(b.[Name])), 255) AS NVARCHAR(255)),
               bp.DeletedAtUtc,
               bp.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.BoardPhase AS l
                               WHERE l.BoardId = bp.BoardId AND l.IsDeleted = 0
                                 AND l.BoardPhaseId <> bp.BoardPhaseId
                                 AND l.[Name] = bp.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.BoardPhase AS l
                               WHERE l.BoardId = bp.BoardId AND l.IsDeleted = 0
                                 AND l.BoardPhaseId <> bp.BoardPhaseId
                                 AND l.[Name] = bp.[Name]
                           ) THEN N'An active phase on this board already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.BoardPhase AS bp
        JOIN app.Board AS b ON b.BoardId = bp.BoardId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.BoardPhase')
          AND b.ProjectId = @ProjectId AND bp.IsDeleted = 1

        UNION ALL

        -- 28. BoardSprint
        SELECT CAST(N'app.BoardSprint' AS NVARCHAR(128)),
               bs.BoardSprintId,
               CAST(LEFT(LTRIM(RTRIM(bs.[Name])), 255) AS NVARCHAR(255)),
               CAST(b.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(b.[Name])), 255) AS NVARCHAR(255)),
               bs.DeletedAtUtc,
               bs.DeletedBy,
               CAST(CASE WHEN bs.[State] = 'active' AND EXISTS (
                               SELECT 1 FROM app.BoardSprint AS l
                               WHERE l.BoardId = bs.BoardId AND l.IsDeleted = 0
                                 AND l.[State] = 'active' AND l.BoardSprintId <> bs.BoardSprintId
                           ) THEN 'active_sprint' END AS VARCHAR(16)),
               CAST(CASE WHEN bs.[State] = 'active' AND EXISTS (
                               SELECT 1 FROM app.BoardSprint AS l
                               WHERE l.BoardId = bs.BoardId AND l.IsDeleted = 0
                                 AND l.[State] = 'active' AND l.BoardSprintId <> bs.BoardSprintId
                           ) THEN N'Board already has an active sprint; restoring sets state to planned' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.BoardSprint AS bs
        JOIN app.Board AS b ON b.BoardId = bs.BoardId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.BoardSprint')
          AND b.ProjectId = @ProjectId AND bs.IsDeleted = 1

        UNION ALL

        -- 29. BoardCard
        SELECT CAST(N'app.BoardCard' AS NVARCHAR(128)),
               card.BoardCardId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(card.Title, req.Requirement, kd.KeyRequirement))), 255), N''),
                             N'Card #' + CAST(card.BoardCardId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(CASE WHEN b.IsDeleted = 1 OR col.IsDeleted = 1 THEN 1 ELSE 0 END AS BIT),
               CAST(CASE WHEN col.IsDeleted = 1
                         THEN LEFT(CONCAT(b.[Name], N' / ', col.[Name]), 255)
                         ELSE LEFT(LTRIM(RTRIM(b.[Name])), 255)
                    END AS NVARCHAR(255)),
               card.DeletedAtUtc,
               card.DeletedBy,
               CAST(CASE WHEN (card.RequirementId IS NOT NULL AND EXISTS (
                                   SELECT 1 FROM app.BoardCard AS l
                                   WHERE l.BoardId = card.BoardId AND l.RequirementId = card.RequirementId
                                     AND l.IsDeleted = 0 AND l.BoardCardId <> card.BoardCardId
                               ))
                           OR (card.KeyDeliverableId IS NOT NULL AND EXISTS (
                                   SELECT 1 FROM app.BoardCard AS l
                                   WHERE l.BoardId = card.BoardId AND l.KeyDeliverableId = card.KeyDeliverableId
                                     AND l.IsDeleted = 0 AND l.BoardCardId <> card.BoardCardId
                               )) THEN 'unique' END AS VARCHAR(16)),
               CAST(CASE WHEN card.RequirementId IS NOT NULL AND EXISTS (
                                   SELECT 1 FROM app.BoardCard AS l
                                   WHERE l.BoardId = card.BoardId AND l.RequirementId = card.RequirementId
                                     AND l.IsDeleted = 0 AND l.BoardCardId <> card.BoardCardId
                               ) THEN N'This requirement is already packaged on the board'
                         WHEN card.KeyDeliverableId IS NOT NULL AND EXISTS (
                                   SELECT 1 FROM app.BoardCard AS l
                                   WHERE l.BoardId = card.BoardId AND l.KeyDeliverableId = card.KeyDeliverableId
                                     AND l.IsDeleted = 0 AND l.BoardCardId <> card.BoardCardId
                               ) THEN N'This deliverable is already packaged on the board'
                    END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.BoardCard AS card
        JOIN app.Board AS b ON b.BoardId = card.BoardId
        JOIN app.BoardColumn AS col ON col.BoardColumnId = card.BoardColumnId
        LEFT JOIN app.Requirement AS req ON req.RequirementId = card.RequirementId
        LEFT JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = card.KeyDeliverableId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.BoardCard')
          AND b.ProjectId = @ProjectId AND card.IsDeleted = 1

        UNION ALL

        -- 30. Checklist
        SELECT CAST(N'app.Checklist' AS NVARCHAR(128)),
               c.ChecklistId,
               CAST(LEFT(LTRIM(RTRIM(c.[Name])), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               c.DeletedAtUtc,
               c.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Checklist AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.ChecklistId <> c.ChecklistId
                                 AND l.[Name] = c.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Checklist AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.ChecklistId <> c.ChecklistId
                                 AND l.[Name] = c.[Name]
                           ) THEN N'An active checklist already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Checklist AS c
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Checklist')
          AND c.ProjectId = @ProjectId AND c.IsDeleted = 1

        UNION ALL

        -- 31. ChecklistColumn
        SELECT CAST(N'app.ChecklistColumn' AS NVARCHAR(128)),
               cc.ChecklistColumnId,
               CAST(LEFT(LTRIM(RTRIM(cc.[Name])), 255) AS NVARCHAR(255)),
               CAST(c.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(c.[Name])), 255) AS NVARCHAR(255)),
               cc.DeletedAtUtc,
               cc.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.ChecklistColumn AS l
                               WHERE l.ChecklistId = cc.ChecklistId AND l.IsDeleted = 0
                                 AND l.ChecklistColumnId <> cc.ChecklistColumnId
                                 AND l.[Name] = cc.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.ChecklistColumn AS l
                               WHERE l.ChecklistId = cc.ChecklistId AND l.IsDeleted = 0
                                 AND l.ChecklistColumnId <> cc.ChecklistColumnId
                                 AND l.[Name] = cc.[Name]
                           ) THEN N'An active column in this checklist already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.ChecklistColumn AS cc
        JOIN app.Checklist AS c ON c.ChecklistId = cc.ChecklistId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.ChecklistColumn')
          AND cc.ProjectId = @ProjectId AND cc.IsDeleted = 1

        UNION ALL

        -- 32. ChecklistItem
        SELECT CAST(N'app.ChecklistItem' AS NVARCHAR(128)),
               ci.ChecklistItemId,
               CAST(LEFT(LTRIM(RTRIM(ci.Title)), 255) AS NVARCHAR(255)),
               CAST(c.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(c.[Name])), 255) AS NVARCHAR(255)),
               ci.DeletedAtUtc,
               ci.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.ChecklistItem AS ci
        JOIN app.Checklist AS c ON c.ChecklistId = ci.ChecklistId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.ChecklistItem')
          AND ci.ProjectId = @ProjectId AND ci.IsDeleted = 1

        UNION ALL

        -- 33. BpmnDiagram
        SELECT CAST(N'app.BpmnDiagram' AS NVARCHAR(128)),
               bd.BpmnDiagramId,
               CAST(LEFT(LTRIM(RTRIM(bd.[Name])), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               bd.DeletedAtUtc,
               bd.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.BpmnDiagram AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.BpmnDiagramId <> bd.BpmnDiagramId
                                 AND l.[Name] = bd.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.BpmnDiagram AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.BpmnDiagramId <> bd.BpmnDiagramId
                                 AND l.[Name] = bd.[Name]
                           ) THEN N'An active BPMN diagram already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.BpmnDiagram AS bd
        WHERE (@EntityName IS NULL OR @EntityName = N'app.BpmnDiagram')
          AND bd.ProjectId = @ProjectId AND bd.IsDeleted = 1

        UNION ALL

        -- 34. Whiteboard
        SELECT CAST(N'app.Whiteboard' AS NVARCHAR(128)),
               wb.WhiteboardId,
               CAST(LEFT(LTRIM(RTRIM(wb.[Name])), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               wb.DeletedAtUtc,
               wb.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Whiteboard AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.WhiteboardId <> wb.WhiteboardId
                                 AND l.[Name] = wb.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.Whiteboard AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.WhiteboardId <> wb.WhiteboardId
                                 AND l.[Name] = wb.[Name]
                           ) THEN N'An active whiteboard already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Whiteboard AS wb
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Whiteboard')
          AND wb.ProjectId = @ProjectId AND wb.IsDeleted = 1

        UNION ALL

        -- 35. RequirementCanvas
        SELECT CAST(N'app.RequirementCanvas' AS NVARCHAR(128)),
               rc.RequirementCanvasId,
               CAST(LEFT(LTRIM(RTRIM(rc.[Name])), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               rc.DeletedAtUtc,
               rc.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.RequirementCanvas AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.RequirementCanvasId <> rc.RequirementCanvasId
                                 AND l.[Name] = rc.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.RequirementCanvas AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.RequirementCanvasId <> rc.RequirementCanvasId
                                 AND l.[Name] = rc.[Name]
                           ) THEN N'An active requirement canvas already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.RequirementCanvas AS rc
        WHERE (@EntityName IS NULL OR @EntityName = N'app.RequirementCanvas')
          AND rc.ProjectId = @ProjectId AND rc.IsDeleted = 1

        UNION ALL

        -- 36. Financial
        SELECT CAST(N'app.Financial' AS NVARCHAR(128)),
               f.FinancialId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(f.Title, N''), f.BudgetEnvelope))), 255), N''),
                             N'Financial #' + CAST(f.FinancialId AS NVARCHAR(16))) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               f.DeletedAtUtc,
               f.DeletedBy,
               CAST(CASE WHEN f.Title IS NOT NULL AND LTRIM(RTRIM(f.Title)) <> N'' AND EXISTS (
                               SELECT 1 FROM app.Financial AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.FinancialId <> f.FinancialId
                                 AND l.Title = f.Title
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN f.Title IS NOT NULL AND LTRIM(RTRIM(f.Title)) <> N'' AND EXISTS (
                               SELECT 1 FROM app.Financial AS l
                               WHERE l.ProjectId = @ProjectId AND l.IsDeleted = 0
                                 AND l.FinancialId <> f.FinancialId
                                 AND l.Title = f.Title
                           ) THEN N'An active financial already has this title' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.Financial AS f
        WHERE (@EntityName IS NULL OR @EntityName = N'app.Financial')
          AND f.ProjectId = @ProjectId AND f.IsDeleted = 1

        UNION ALL

        -- 37. FinancialDocument
        SELECT CAST(N'app.FinancialDocument' AS NVARCHAR(128)),
               fd.FinancialDocumentId,
               CAST(LEFT(LTRIM(RTRIM(fd.[Name])), 255) AS NVARCHAR(255)),
               CAST(f.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(f.Title, N''), f.BudgetEnvelope))), 255) AS NVARCHAR(255)),
               fd.DeletedAtUtc,
               fd.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.FinancialDocument AS l
                               WHERE l.FinancialId = fd.FinancialId AND l.IsDeleted = 0
                                 AND l.FinancialDocumentId <> fd.FinancialDocumentId
                                 AND l.[Name] = fd.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.FinancialDocument AS l
                               WHERE l.FinancialId = fd.FinancialId AND l.IsDeleted = 0
                                 AND l.FinancialDocumentId <> fd.FinancialDocumentId
                                 AND l.[Name] = fd.[Name]
                           ) THEN N'An active document on this financial already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.FinancialDocument AS fd
        JOIN app.Financial AS f ON f.FinancialId = fd.FinancialId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.FinancialDocument')
          AND f.ProjectId = @ProjectId AND fd.IsDeleted = 1

        UNION ALL

        -- 38. FinancialLine
        SELECT CAST(N'app.FinancialLine' AS NVARCHAR(128)),
               fl.FinancialLineId,
               CAST(LEFT(LTRIM(RTRIM(fl.[Description])), 255) AS NVARCHAR(255)),
               CAST(f.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(f.Title, N''), f.BudgetEnvelope))), 255) AS NVARCHAR(255)),
               fl.DeletedAtUtc,
               fl.DeletedBy,
               CAST(CASE WHEN fl.KeyDeliverableId IS NOT NULL AND EXISTS (
                               SELECT 1 FROM app.FinancialLine AS l
                               WHERE l.FinancialId = fl.FinancialId AND l.IsDeleted = 0
                                 AND l.KeyDeliverableId = fl.KeyDeliverableId
                                 AND l.FinancialLineId <> fl.FinancialLineId
                           ) THEN 'unique' END AS VARCHAR(16)),
               CAST(CASE WHEN fl.KeyDeliverableId IS NOT NULL AND EXISTS (
                               SELECT 1 FROM app.FinancialLine AS l
                               WHERE l.FinancialId = fl.FinancialId AND l.IsDeleted = 0
                                 AND l.KeyDeliverableId = fl.KeyDeliverableId
                                 AND l.FinancialLineId <> fl.FinancialLineId
                           ) THEN N'An active budget line on this financial already links to the same WBS deliverable' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.FinancialLine AS fl
        JOIN app.Financial AS f ON f.FinancialId = fl.FinancialId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.FinancialLine')
          AND f.ProjectId = @ProjectId AND fl.IsDeleted = 1

        UNION ALL

        -- 39. FinancialTransaction
        SELECT CAST(N'app.FinancialTransaction' AS NVARCHAR(128)),
               ft.FinancialTransactionId,
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(ft.Reference, N''), ft.[Description]))), 255), N''),
                             CAST(ft.Amount AS NVARCHAR(32))) AS NVARCHAR(255)),
               CAST(CASE WHEN f.IsDeleted = 1 OR fl.IsDeleted = 1 THEN 1 ELSE 0 END AS BIT),
               CAST(LEFT(LTRIM(RTRIM(fl.[Description])), 255) AS NVARCHAR(255)),
               ft.DeletedAtUtc,
               ft.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.FinancialTransaction AS ft
        JOIN app.FinancialLine AS fl ON fl.FinancialLineId = ft.FinancialLineId
        JOIN app.Financial AS f ON f.FinancialId = fl.FinancialId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.FinancialTransaction')
          AND f.ProjectId = @ProjectId AND ft.IsDeleted = 1

        UNION ALL

        -- 40. FinancialTaxProfile
        SELECT CAST(N'app.FinancialTaxProfile' AS NVARCHAR(128)),
               ftp.FinancialTaxProfileId,
               CAST(LEFT(LTRIM(RTRIM(ftp.[Name])), 255) AS NVARCHAR(255)),
               CAST(f.IsDeleted AS BIT),
               CAST(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(f.Title, N''), f.BudgetEnvelope))), 255) AS NVARCHAR(255)),
               ftp.DeletedAtUtc,
               ftp.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.FinancialTaxProfile AS l
                               WHERE l.FinancialId = ftp.FinancialId AND l.IsDeleted = 0
                                 AND l.FinancialTaxProfileId <> ftp.FinancialTaxProfileId
                                 AND l.[Name] = ftp.[Name]
                           ) THEN 'name' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.FinancialTaxProfile AS l
                               WHERE l.FinancialId = ftp.FinancialId AND l.IsDeleted = 0
                                 AND l.FinancialTaxProfileId <> ftp.FinancialTaxProfileId
                                 AND l.[Name] = ftp.[Name]
                           ) THEN N'An active tax profile on this financial already has this name' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.FinancialTaxProfile AS ftp
        JOIN app.Financial AS f ON f.FinancialId = ftp.FinancialId
        WHERE (@EntityName IS NULL OR @EntityName = N'app.FinancialTaxProfile')
          AND f.ProjectId = @ProjectId AND ftp.IsDeleted = 1

        UNION ALL

        -- 41. FileAttachment
        SELECT CAST(N'app.FileAttachment' AS NVARCHAR(128)),
               fa.FileAttachmentId,
               CAST(LEFT(LTRIM(RTRIM(fa.FileName)), 255) AS NVARCHAR(255)),
               CAST(CASE WHEN daf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN da.DailyActivityId IS NULL OR da.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN nf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN n.NoteId IS NULL OR n.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN fdf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN fd.FinancialDocumentId IS NULL OR fd.IsDeleted = 1
                                     OR fn.FinancialId IS NULL OR fn.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN pf.FileAttachmentId IS NOT NULL THEN 0
                         WHEN kdf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN kdo.KeyDeliverableId IS NULL OR kdo.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN rqf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN rqo.RequirementId IS NULL OR rqo.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN spf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN spo.SupplierId IS NULL OR spo.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN mtf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN mto.MeetingId IS NULL OR mto.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN dcf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN dco.DecisionId IS NULL OR dco.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN rif.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN rio.RiskIssueId IS NULL OR rio.IsDeleted = 1 THEN 1 ELSE 0 END
                         WHEN bcf.FileAttachmentId IS NOT NULL
                         THEN CASE WHEN bco.BoardCardId IS NULL OR bco.IsDeleted = 1
                                     OR bco_b.BoardId IS NULL OR bco_b.IsDeleted = 1 THEN 1 ELSE 0 END
                         ELSE 1
                    END AS BIT),
               CAST(COALESCE(NULLIF(LEFT(LTRIM(RTRIM(COALESCE(NULLIF(da.Task, N''), da.MyActivity))), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(n.Title)), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(fd.[Name])), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(pfo.ProjectName)), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(kdo.KeyRequirement)), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(rqo.Requirement)), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(spo.SupplierName)), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(mto.[Subject])), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(dco.Title)), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(rio.[Description])), 255), N''),
                             NULLIF(LEFT(LTRIM(RTRIM(bco.Title)), 255), N''),
                             CASE WHEN bco.BoardCardId IS NOT NULL
                                  THEN N'Card #' + CAST(bco.BoardCardId AS NVARCHAR(16)) END) AS NVARCHAR(255)),
               fa.DeletedAtUtc,
               fa.DeletedBy,
               CAST(NULL AS VARCHAR(16)),
               CAST(NULL AS NVARCHAR(500)),
               fa.StoragePath,
               fa.SizeBytes
        FROM app.FileAttachment AS fa
        LEFT JOIN app.DailyActivityFile AS daf ON daf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.DailyActivity AS da ON da.DailyActivityId = daf.DailyActivityId
        LEFT JOIN app.NoteFile AS nf ON nf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Note AS n ON n.NoteId = nf.NoteId
        LEFT JOIN app.FinancialDocumentFile AS fdf ON fdf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.FinancialDocument AS fd ON fd.FinancialDocumentId = fdf.FinancialDocumentId
        LEFT JOIN app.Financial AS fn ON fn.FinancialId = fd.FinancialId
        LEFT JOIN app.ProjectFile AS pf ON pf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Project AS pfo ON pfo.ProjectId = pf.ProjectId
        LEFT JOIN app.KeyDeliverableFile AS kdf ON kdf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.KeyDeliverable AS kdo ON kdo.KeyDeliverableId = kdf.KeyDeliverableId
        LEFT JOIN app.RequirementFile AS rqf ON rqf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Requirement AS rqo ON rqo.RequirementId = rqf.RequirementId
        LEFT JOIN app.SupplierFile AS spf ON spf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Supplier AS spo ON spo.SupplierId = spf.SupplierId
        LEFT JOIN app.MeetingFile AS mtf ON mtf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Meeting AS mto ON mto.MeetingId = mtf.MeetingId
        LEFT JOIN app.DecisionFile AS dcf ON dcf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.Decision AS dco ON dco.DecisionId = dcf.DecisionId
        LEFT JOIN app.RiskIssueFile AS rif ON rif.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.RiskIssue AS rio ON rio.RiskIssueId = rif.RiskIssueId
        LEFT JOIN app.BoardCardFile AS bcf ON bcf.FileAttachmentId = fa.FileAttachmentId
        LEFT JOIN app.BoardCard AS bco ON bco.BoardCardId = bcf.BoardCardId
        LEFT JOIN app.Board AS bco_b ON bco_b.BoardId = bco.BoardId
        LEFT JOIN app.WhiteboardFile AS wbf ON wbf.FileAttachmentId = fa.FileAttachmentId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId,
                    COALESCE(n.VisibilityScope, mto.VisibilityScope, kdo.VisibilityScope, rio.VisibilityScope)) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.FileAttachment')
          AND fa.ProjectId = @ProjectId AND fa.IsDeleted = 1
          -- A whiteboard's picture comes back with its whiteboard, never alone.
          AND wbf.FileAttachmentId IS NULL
          AND vis.CanSee = 1

        UNION ALL

        -- 42. GovernanceReport
        SELECT CAST(N'app.GovernanceReport' AS NVARCHAR(128)),
               gr.ReportId,
               CAST(LEFT(CONCAT(gr.DocumentNumber, N' ', gr.Title), 255) AS NVARCHAR(255)),
               CAST(0 AS BIT),
               CAST(NULL AS NVARCHAR(255)),
               gr.DeletedAtUtc,
               gr.DeletedBy,
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.GovernanceReport AS l
                               WHERE l.ProjectId = gr.ProjectId AND l.IsDeleted = 0
                                 AND l.ReportId <> gr.ReportId
                                 AND l.DocumentNumber = gr.DocumentNumber
                           ) THEN 'unique' END AS VARCHAR(16)),
               CAST(CASE WHEN EXISTS (
                               SELECT 1 FROM app.GovernanceReport AS l
                               WHERE l.ProjectId = gr.ProjectId AND l.IsDeleted = 0
                                 AND l.ReportId <> gr.ReportId
                                 AND l.DocumentNumber = gr.DocumentNumber
                           ) THEN N'An active report in this project already has this document number' END AS NVARCHAR(500)),
               CAST(NULL AS VARCHAR(80)),
               CAST(NULL AS BIGINT)
        FROM app.GovernanceReport AS gr
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, gr.VisibilityScope) AS vis
        WHERE (@EntityName IS NULL OR @EntityName = N'app.GovernanceReport')
          AND gr.ProjectId = @ProjectId AND gr.IsDeleted = 1
          AND vis.CanSee = 1
    )
    SELECT i.EntityName,
           i.EntityId,
           i.DisplayName,
           i.ParentDeleted,
           i.ParentLabel,
           i.DeletedAtUtc,
           i.DeletedBy,
           u.DisplayName AS DeletedByName,
           i.CollisionKind,
           i.CollisionDetail,
           i.StoragePath,
           i.SizeBytes,
           TotalCount = COUNT(*) OVER ()
    FROM items AS i
    LEFT JOIN auth.[User] AS u ON u.UserId = i.DeletedBy
    WHERE (@EntityName IS NULL OR i.EntityName = @EntityName)
      AND (@Escaped IS NULL
           OR i.DisplayName LIKE N'%' + @Escaped + N'%' ESCAPE N'\'
           OR i.EntityName LIKE N'%' + @Escaped + N'%' ESCAPE N'\'
           OR ISNULL(i.ParentLabel, N'') LIKE N'%' + @Escaped + N'%' ESCAPE N'\')
    ORDER BY COALESCE(i.DeletedAtUtc, CONVERT(DATETIME2, '1900-01-01')) DESC,
             i.EntityName ASC,
             i.EntityId DESC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
