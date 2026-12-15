-- usp_Project_GetById — fetch one active app.Project row; THROW 50001 when absent/soft-deleted.
-- Row-level access: the actor needs Viewer on the project (dbo.usp_Project_AssertAccess,
--   ADR-0021; FORBIDDEN_ROW 50003).
-- PlanNote: the sticky note beside the work breakdown chart (ADR-0052), written only by
--   usp_KeyDeliverable_SetPlanNote.
-- Entity app.Project (source: tblProjectFramework). Module: database-schema-and-procs (#3).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_GetById
    @ProjectId INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer';

    SELECT ProjectId,
           [ProjectName],
           [ProjectManager],
           [ProjectManagerPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = Project.ProjectManagerPersonId) AS ProjectManagerPersonName,
           [BusinessAnalyst],
           [BusinessAnalystPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = Project.BusinessAnalystPersonId) AS BusinessAnalystPersonName,
           [ProjectDocs],
           [ProjectSponsor],
           [ProjectSponsorPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = Project.ProjectSponsorPersonId) AS ProjectSponsorPersonName,
           [DateOfProject],
           [ProblemStatement],
           [CurrentState],
           [FutureState],
           [UserImpact],
           [Mandate],
           [ProjectStatusCom],
           [ExistBusMod],
           [A1],
           [DA],
           [DAS],
           [DO],
           [FinancingSource],
           [FinancingCost],
           [RecurrentCost],
           [PurchaseEquipment],
           [EquipmentNotes],
           [StartDate],
           [EndDate],
           [SimilarProject],
           [ProjectPriority],
           [EstimatedCompletionDate],
           [ProjectStatus],
           [ProjectPhase],
           [RiskLevel],
           [PoRequisitionStatus],
           [RequisitionStatus],
           [DoNothing],
           [AlternativeSolutions],
           [ExpectedBenefits],
           [SuccessMetrics],
           [EstimatedRoi],
           [ProjectScope],
           [KeyDependencies],
           ProjectCode,
           GovernanceMode,
           TailoringNotes,
           ProgressRollupMode,
           WorkingDaysMode,
           WorkweekMask,
           ObjectiveAlignment = (SELECT a.Label AS label
                                 FROM app.ProjectObjectiveAlignment AS a
                                 WHERE a.ProjectId = @ProjectId
                                 ORDER BY a.Label
                                 FOR JSON PATH),
           PlanNote,
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer,
           IsTemplate
    FROM app.Project
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
END;
GO
