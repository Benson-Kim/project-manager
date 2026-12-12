-- usp_Project_Delete — soft delete with rowversion concurrency + in-transaction audit.
-- Row-level access: the actor needs Manager on the project (dbo.usp_Project_AssertAccess,
--   ADR-0021; FORBIDDEN_ROW 50003).
-- Entity app.Project (source: tblProjectFramework). Module: database-schema-and-procs (#3).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_Delete
    @ProjectId INT,
    @RowVer BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(RowVer AS BIGINT)
         FROM app.Project WITH (UPDLOCK, HOLDLOCK)
         WHERE ProjectId = @ProjectId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();
    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ProjectId, [ProjectName], [ProjectManager], [BusinessAnalyst], [ProjectDocs], [ProjectSponsor], [DateOfProject], [ProblemStatement], [CurrentState], [FutureState], [UserImpact], [Mandate], [ProjectStatusCom], [ExistBusMod], [A1], [DA], [DAS], [PurchaseOrder], [Requisition], [DO], [FinancingSource], [FinancingCost], [RecurrentCost], [PurchaseEquipment], [EquipmentNotes], [StartDate], [EndDate], [SimilarProject], [ProjectPriority], [EstimatedCompletionDate], [ProjectStatus], [ProjectPhase], [RiskLevel]
         FROM app.Project WHERE ProjectId = @ProjectId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Project SET
        IsDeleted    = 1,
        DeletedAtUtc = @Now,
        DeletedBy    = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Project not found', 1;
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.Project', CAST(@ProjectId AS NVARCHAR(64)), @Before);

    -- Cascade soft-deletes strictly parent-before-child so lock order matches every domain proc
    -- and no concurrent AddFile/Update can deadlock or insert a live attachment under a deleted owner.
    UPDATE app.Notebook SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    UPDATE app.Note SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    UPDATE ns SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.NoteSection AS ns
    JOIN app.Note AS n ON n.NoteId = ns.NoteId
    WHERE n.ProjectId = @ProjectId AND ns.IsDeleted = 0;

    UPDATE nt SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.NoteTab AS nt
    JOIN app.Note AS n ON n.NoteId = nt.NoteId
    WHERE n.ProjectId = @ProjectId AND nt.IsDeleted = 0;

    UPDATE c SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.NotePageComment AS c
    JOIN app.NoteTab AS nt ON nt.NoteTabId = c.NoteTabId
    JOIN app.Note AS n ON n.NoteId = nt.NoteId
    WHERE n.ProjectId = @ProjectId AND c.IsDeleted = 0;

    UPDATE r SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.NotePageCommentReply AS r
    JOIN app.NotePageComment AS c ON c.NotePageCommentId = r.NotePageCommentId
    JOIN app.NoteTab AS nt ON nt.NoteTabId = c.NoteTabId
    JOIN app.Note AS n ON n.NoteId = nt.NoteId
    WHERE n.ProjectId = @ProjectId AND r.IsDeleted = 0;

    UPDATE app.Financial SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    UPDATE fd SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.FinancialDocument AS fd
    JOIN app.Financial AS fin ON fin.FinancialId = fd.FinancialId
    WHERE fin.ProjectId = @ProjectId AND fd.IsDeleted = 0;

    UPDATE tp SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.FinancialTaxProfile AS tp
    JOIN app.Financial AS fin ON fin.FinancialId = tp.FinancialId
    WHERE fin.ProjectId = @ProjectId AND tp.IsDeleted = 0;

    UPDATE l SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.FinancialLine AS l
    JOIN app.Financial AS fin ON fin.FinancialId = l.FinancialId
    WHERE fin.ProjectId = @ProjectId AND l.IsDeleted = 0;

    UPDATE t SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    FROM app.FinancialTransaction AS t
    JOIN app.FinancialLine AS l ON l.FinancialLineId = t.FinancialLineId
    JOIN app.Financial AS fin ON fin.FinancialId = l.FinancialId
    WHERE fin.ProjectId = @ProjectId AND t.IsDeleted = 0;

    UPDATE app.DailyActivity SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    -- Cascade soft-delete attachments LAST (after all parents are X-locked and marked deleted)
    -- and audit each row so quota and retention sweeps stay accurate.
    DECLARE @RemovedFiles TABLE (FileAttachmentId INT PRIMARY KEY);
    UPDATE f SET
        IsDeleted    = 1,
        DeletedAtUtc = @Now,
        DeletedBy    = @ActorUserId
    OUTPUT inserted.FileAttachmentId INTO @RemovedFiles
    FROM app.FileAttachment AS f
    WHERE f.IsDeleted = 0
      AND (
          f.ProjectId = @ProjectId
          OR EXISTS (
              SELECT 1 FROM app.DailyActivityFile AS daf
              JOIN app.DailyActivity AS da ON da.DailyActivityId = daf.DailyActivityId
              WHERE daf.FileAttachmentId = f.FileAttachmentId AND da.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.NoteFile AS nf
              JOIN app.Note AS n ON n.NoteId = nf.NoteId
              WHERE nf.FileAttachmentId = f.FileAttachmentId AND n.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.FinancialDocumentFile AS fdf
              JOIN app.FinancialDocument AS fd ON fd.FinancialDocumentId = fdf.FinancialDocumentId
              JOIN app.Financial AS fin ON fin.FinancialId = fd.FinancialId
              WHERE fdf.FileAttachmentId = f.FileAttachmentId AND fin.ProjectId = @ProjectId
          )
      );

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.FileAttachment', CAST(r.FileAttachmentId AS NVARCHAR(64)),
           (SELECT f.FileAttachmentId, @ProjectId AS ProjectId, f.FileName,
                   f.ContentType, f.SizeBytes, f.Sha256, f.StorageLocation
            FROM app.FileAttachment AS f WHERE f.FileAttachmentId = r.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @RemovedFiles AS r;

    COMMIT;
END;
GO
