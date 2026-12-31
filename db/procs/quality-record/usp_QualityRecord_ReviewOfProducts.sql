-- usp_QualityRecord_ReviewOfProducts — the Review of Products roll-up the end-stage and end-project
--   reports show: one row per product of the project, with the quality checks planned against it,
--   the checks completed, the approvals recorded and the off-specifications raised.
-- Viewer access: the roll-up only counts rows the register already shows, so a product Internal to
--   someone who may not see it is left out.
--   A completed check is one with a CompletedDate or a result past review; an approval is a check
--   with an approver and an approval date; an off-specification is a check whose result is Off-Spec.
-- Products with no quality check at all are returned with zeroes, so the report shows the gap.
-- Entity app.QualityRecord (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_QualityRecord_ReviewOfProducts
    @ProjectId   INT,
    @StageId     INT = NULL,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'governance:read';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT k.KeyDeliverableId,
           k.[KeyRequirement] AS ProductName,
           COUNT(q.QualityRecordId) AS QualityRecordsPlanned,
           SUM(CASE WHEN q.QualityRecordId IS NOT NULL
                     AND (q.CompletedDate IS NOT NULL
                          OR q.[Result] IN (N'Passed', N'Conditional', N'Off-Spec'))
                    THEN 1 ELSE 0 END) AS QualityRecordsCompleted,
           SUM(CASE WHEN q.ApproverStakeholderId IS NOT NULL AND q.ApprovalDate IS NOT NULL
                    THEN 1 ELSE 0 END) AS ApprovalRecords,
           SUM(CASE WHEN q.[Result] = N'Off-Spec' THEN 1 ELSE 0 END) AS OffSpecifications
    FROM app.KeyDeliverable k
    LEFT JOIN app.QualityRecord q
           ON q.KeyDeliverableId = k.KeyDeliverableId
          AND q.IsDeleted = 0
          AND (@StageId IS NULL OR q.StageId = @StageId)
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
    WHERE k.ProjectId = @ProjectId
      AND vis.CanSee = 1
      AND k.IsDeleted = 0
      AND (@StageId IS NULL OR k.StageId = @StageId)
    GROUP BY k.KeyDeliverableId, k.[KeyRequirement]
    ORDER BY k.[KeyRequirement] ASC, k.KeyDeliverableId ASC;
END;
GO
