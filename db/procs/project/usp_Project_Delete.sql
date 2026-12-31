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

    DECLARE @CurrentVer BIGINT, @ProjectName NVARCHAR(255);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT),
           @ProjectName = NULLIF(LEFT(LTRIM(RTRIM([ProjectName])), 255), N'')
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    -- Holds off uploads and saves to the project's whiteboards until this commits. Taken while the
    -- project row is only update-locked, which an upload's foreign key check still passes, and read
    -- from the row itself, which is what those procs lock.
    DECLARE @Boards BIGINT;
    SELECT @Boards = MAX(CAST(RowVer AS BIGINT))
    FROM app.Whiteboard WITH (UPDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;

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

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @ProjectId, N'Delete', N'app.Project', CAST(@ProjectId AS NVARCHAR(64)), @ProjectName, @Before);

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
          OR EXISTS (
              SELECT 1 FROM app.ProjectFile AS pf
              WHERE pf.FileAttachmentId = f.FileAttachmentId AND pf.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.KeyDeliverableFile AS kdf
              JOIN app.KeyDeliverable AS kdfo ON kdfo.KeyDeliverableId = kdf.KeyDeliverableId
              WHERE kdf.FileAttachmentId = f.FileAttachmentId AND kdfo.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.RequirementFile AS rqf
              JOIN app.Requirement AS rqfo ON rqfo.RequirementId = rqf.RequirementId
              WHERE rqf.FileAttachmentId = f.FileAttachmentId AND rqfo.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.SupplierFile AS spf
              JOIN app.Supplier AS spfo ON spfo.SupplierId = spf.SupplierId
              WHERE spf.FileAttachmentId = f.FileAttachmentId AND spfo.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.MeetingFile AS mtf
              JOIN app.Meeting AS mtfo ON mtfo.MeetingId = mtf.MeetingId
              WHERE mtf.FileAttachmentId = f.FileAttachmentId AND mtfo.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.DecisionFile AS dcf
              JOIN app.Decision AS dcfo ON dcfo.DecisionId = dcf.DecisionId
              WHERE dcf.FileAttachmentId = f.FileAttachmentId AND dcfo.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.RiskIssueFile AS rif
              JOIN app.RiskIssue AS rifo ON rifo.RiskIssueId = rif.RiskIssueId
              WHERE rif.FileAttachmentId = f.FileAttachmentId AND rifo.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.BoardCardFile AS bcf
              JOIN app.BoardCard AS bc ON bc.BoardCardId = bcf.BoardCardId
              JOIN app.Board AS bb ON bb.BoardId = bc.BoardId
              WHERE bcf.FileAttachmentId = f.FileAttachmentId AND bb.ProjectId = @ProjectId
          )
          OR EXISTS (
              SELECT 1 FROM app.WhiteboardFile AS wbf
              JOIN app.Whiteboard AS wbfo ON wbfo.WhiteboardId = wbf.WhiteboardId
              WHERE wbf.FileAttachmentId = f.FileAttachmentId AND wbfo.ProjectId = @ProjectId
          )
      );

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.FileAttachment', CAST(r.FileAttachmentId AS NVARCHAR(64)),
           @ProjectId, NULLIF(LEFT(f2.FileName, 255), N''),
           (SELECT f.FileAttachmentId, @ProjectId AS ProjectId, f.FileName,
                   f.ContentType, f.SizeBytes, f.Sha256, f.StorageLocation
            FROM app.FileAttachment AS f WHERE f.FileAttachmentId = r.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @RemovedFiles AS r
    JOIN app.FileAttachment AS f2 ON f2.FileAttachmentId = r.FileAttachmentId;

    DELETE FROM app.SearchDocument WHERE ProjectId = @ProjectId;

    COMMIT;
END;
GO
