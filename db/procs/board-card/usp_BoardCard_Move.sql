-- usp_BoardCard_Move — move one card to a column, optionally to a sprint, and to a place in the
-- board-wide order; returns the moved card (BoardId included, so the caller can revalidate).
-- Write order (ADR-0038, pinned by src/tests/board-sql-guardrails.test.ts): lock the board row,
--   THEN assert access, THEN check the WIP limit. The lock is what makes the limit hold: two people
--   dragging into the last free slot serialise on the board row, so the second one sees the first's
--   card and gets 50007.
-- Row-level access: Contributor on the board with 'boards:update' (dbo.usp_Board_AssertAccess).
-- @SprintSet separates "leave the sprint alone" (0) from "set it to @ToSprintId, NULL meaning the
--   backlog" (1). Without it a NULL could not say which was meant, and every column move would
--   silently send the card to the backlog.
-- @BeforeCardId: the card to land in front of, or NULL for the end of the board. The neighbour is
--   read under the lock; if it has moved or gone the client's picture of the order is stale, so the
--   move is refused with CONFLICT 50002 and the client reloads rather than guessing a position.
-- ORDERING — one board-wide rank (SortKey), so the board view and the planning view always agree.
--   A move lands halfway between the neighbour and its predecessor. When those two are adjacent
--   there is nowhere to land, so the board is renumbered back to clean gaps of 2^20 first. A
--   renumber rewrites every live card's SortKey and so bumps every RowVer (LESSONS §29): another
--   user mid-edit gets a CONFLICT. That is the accepted trade-off — the alternative is a board that
--   silently loses its order. Renumbering writes all rows in ONE statement, so the unique index on
--   (BoardId, SortKey) sees only the final, conflict-free set and never raises 2601 as INTERNAL.
-- FLOW (ADR-0092): a move to another column writes one app.BoardCardTransition row. StartedAtUtc is
--   stamped the first time the card leaves the board's first column; CompletedAtUtc is stamped when
--   it enters the last column and cleared when it moves anywhere else (first and last by SortOrder).
-- STATUS SYNC (ADR-0092): when the board syncs (app.Board.SyncDeliverableStatus), the new column is
--   mapped to a live work-item status and the card carries a work item, that item takes the status
--   through dbo.usp_KeyDeliverable_SetStatus (so its parents roll up), in this transaction. It runs
--   only when the actor may change that item (dbo.ufn_AccessLevel_Resolve, ufn_Permission_CanRead,
--   ufn_Visibility_CanSee and ufn_Permission_Overrides, the rule usp_Permission_Require applies to
--   'key-deliverables:update'); otherwise the card still moves and the item is left alone.
-- Entity app.BoardCard. Module: boards (ADR-0038).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_BoardCard_Move
    @BoardCardId   INT,
    @RowVer        BIGINT,
    @ToColumnId    INT,
    @ToSprintId    INT = NULL,
    @SprintSet     BIT = 0,
    @BeforeCardId  INT = NULL,
    @ActorUserId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @BoardId INT;
    SELECT @BoardId = BoardId FROM app.BoardCard
    WHERE BoardCardId = @BoardCardId AND IsDeleted = 0;
    IF @BoardId IS NULL
        THROW 50001, N'NOT_FOUND:Card not found', 1;

    BEGIN TRAN;

    DECLARE @Lock INT, @ProjectId INT;
    SELECT @Lock = BoardId, @ProjectId = ProjectId FROM app.Board WITH (UPDLOCK, HOLDLOCK)
    WHERE BoardId = @BoardId AND IsDeleted = 0;
    IF @Lock IS NULL
        THROW 50001, N'NOT_FOUND:Board not found', 1;

    EXEC dbo.usp_Board_AssertAccess
         @BoardId = @BoardId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'boards:update';

    DECLARE @FromColumnId INT, @FromSprintId INT, @FromSortKey BIGINT;
    SELECT @FromColumnId = BoardColumnId, @FromSprintId = BoardSprintId, @FromSortKey = SortKey
    FROM app.BoardCard
    WHERE BoardCardId = @BoardCardId AND IsDeleted = 0 AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @FromColumnId IS NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.BoardCard WHERE BoardCardId = @BoardCardId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Card not found', 1;
        THROW 50002, N'CONFLICT:The card was changed by someone else', 1;
    END;

    IF NOT EXISTS (SELECT 1 FROM app.BoardColumn
                   WHERE BoardColumnId = @ToColumnId AND BoardId = @BoardId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That column is not on this board', 1;

    DECLARE @NewSprintId INT = CASE WHEN @SprintSet = 1 THEN @ToSprintId ELSE @FromSprintId END;
    IF @SprintSet = 1 AND @ToSprintId IS NOT NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.BoardSprint
                       WHERE BoardSprintId = @ToSprintId AND BoardId = @BoardId AND IsDeleted = 0)
            THROW 50004, N'VALIDATION:That sprint is not on this board', 1;
        IF EXISTS (SELECT 1 FROM app.BoardSprint
                   WHERE BoardSprintId = @ToSprintId AND [State] = 'completed')
            THROW 50004, N'VALIDATION:A completed sprint does not take new cards', 1;
    END;

    -- The card does not count against the limit it is already inside, so a reorder within a full
    -- column still works; a move into a full column from anywhere else does not.
    EXEC dbo.usp_Board_AssertRoom
         @BoardId = @BoardId, @BoardColumnId = @ToColumnId, @ExcludeCardId = @BoardCardId;

    DECLARE @Gap BIGINT = 1048576;
    DECLARE @NewSortKey BIGINT, @BeforeKey BIGINT, @PrevKey BIGINT;

    IF @BeforeCardId IS NULL
    BEGIN
        SELECT @NewSortKey = ISNULL(MAX(SortKey), 0) + @Gap
        FROM app.BoardCard
        WHERE BoardId = @BoardId AND IsDeleted = 0 AND BoardCardId <> @BoardCardId;
    END
    ELSE
    BEGIN
        IF @BeforeCardId = @BoardCardId
            THROW 50004, N'VALIDATION:A card cannot be placed before itself', 1;

        SELECT @BeforeKey = SortKey FROM app.BoardCard
        WHERE BoardCardId = @BeforeCardId AND BoardId = @BoardId AND IsDeleted = 0;
        IF @BeforeKey IS NULL
            THROW 50002, N'CONFLICT:The card it was dropped before has moved', 1;

        SELECT @PrevKey = MAX(SortKey) FROM app.BoardCard
        WHERE BoardId = @BoardId AND IsDeleted = 0
          AND BoardCardId <> @BoardCardId AND SortKey < @BeforeKey;
        SET @PrevKey = ISNULL(@PrevKey, @BeforeKey - (2 * @Gap));

        IF @BeforeKey - @PrevKey < 2
        BEGIN
            -- Every live card in one statement: the index sees only the final, unique set.
            WITH ordered AS (
                SELECT SortKey, ROW_NUMBER() OVER (ORDER BY SortKey, BoardCardId) AS Position
                FROM app.BoardCard
                WHERE BoardId = @BoardId AND IsDeleted = 0
            )
            UPDATE ordered SET SortKey = Position * @Gap;

            SELECT @BeforeKey = SortKey FROM app.BoardCard WHERE BoardCardId = @BeforeCardId;
            SELECT @PrevKey = MAX(SortKey) FROM app.BoardCard
            WHERE BoardId = @BoardId AND IsDeleted = 0
              AND BoardCardId <> @BoardCardId AND SortKey < @BeforeKey;
            SET @PrevKey = ISNULL(@PrevKey, @BeforeKey - (2 * @Gap));
        END;

        SET @NewSortKey = @PrevKey + (@BeforeKey - @PrevKey) / 2;
    END;

    DECLARE @Moved BIT = CASE WHEN @ToColumnId <> @FromColumnId THEN 1 ELSE 0 END;
    DECLARE @Now DATETIME2 = SYSUTCDATETIME(), @FirstColumnId INT, @LastColumnId INT;
    IF @Moved = 1
    BEGIN
        SELECT TOP (1) @FirstColumnId = BoardColumnId FROM app.BoardColumn
        WHERE BoardId = @BoardId AND IsDeleted = 0
        ORDER BY SortOrder ASC, BoardColumnId ASC;
        SELECT TOP (1) @LastColumnId = BoardColumnId FROM app.BoardColumn
        WHERE BoardId = @BoardId AND IsDeleted = 0
        ORDER BY SortOrder DESC, BoardColumnId DESC;
    END;

    UPDATE app.BoardCard SET
        BoardColumnId = @ToColumnId,
        BoardSprintId = @NewSprintId,
        SortKey = @NewSortKey,
        StartedAtUtc = CASE WHEN @Moved = 1 AND StartedAtUtc IS NULL AND @FromColumnId = @FirstColumnId
                            THEN @Now ELSE StartedAtUtc END,
        CompletedAtUtc = CASE WHEN @Moved = 0 THEN CompletedAtUtc
                              WHEN @ToColumnId = @LastColumnId THEN @Now
                              ELSE NULL END,
        UpdatedAtUtc = @Now,
        UpdatedBy = @ActorUserId
    WHERE BoardCardId = @BoardCardId;

    IF @Moved = 1
        INSERT INTO app.BoardCardTransition (BoardCardId, FromColumnId, ToColumnId, MovedBy, MovedAtUtc)
        VALUES (@BoardCardId, @FromColumnId, @ToColumnId, @ActorUserId, @Now);

    DECLARE @CardDisplayName NVARCHAR(255) = (
        SELECT LEFT(COALESCE(c.Title, r.Requirement, kd.[KeyRequirement]), 255)
        FROM app.BoardCard c
        LEFT JOIN app.Requirement r ON r.RequirementId = c.RequirementId
        LEFT JOIN app.KeyDeliverable kd ON kd.KeyDeliverableId = c.KeyDeliverableId
        WHERE c.BoardCardId = @BoardCardId
    );

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Move', N'app.BoardCard', CAST(@BoardCardId AS NVARCHAR(64)), @ProjectId, @CardDisplayName,
            (SELECT @FromColumnId AS BoardColumnId, @FromSprintId AS BoardSprintId,
                    @FromSortKey AS SortKey
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
            (SELECT @ToColumnId AS BoardColumnId, @NewSprintId AS BoardSprintId,
                    @NewSortKey AS SortKey
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    DECLARE @SyncDeliverableId INT, @SyncStatus NVARCHAR(255);
    IF @Moved = 1
        SELECT @SyncDeliverableId = c.KeyDeliverableId, @SyncStatus = o.Label
        FROM app.BoardCard AS c
        JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.SyncDeliverableStatus = 1
        JOIN app.BoardColumn AS col ON col.BoardColumnId = c.BoardColumnId
        JOIN app.LookupOption AS o
          ON o.ListKey = N'key-deliverable.status' AND o.Label = col.MappedDeliverableStatus AND o.IsDeleted = 0
        WHERE c.BoardCardId = @BoardCardId AND c.KeyDeliverableId IS NOT NULL;

    IF @SyncDeliverableId IS NOT NULL
    BEGIN
        DECLARE @ActorRole NVARCHAR(50);
        EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

        DECLARE @SyncRowVer BIGINT, @MayUpdateDeliverable BIT = 0;
        SELECT @SyncRowVer = CAST(kd.RowVer AS BIGINT),
               @MayUpdateDeliverable = CASE
                   WHEN acc.AccessLevel IS NULL OR cr.CanRead = 0 OR vis.CanSee = 0 THEN 0
                   WHEN @ActorRole = N'Admin' THEN 1
                   WHEN N',' + ISNULL(ov.Revokes, N'') + N',' LIKE N'%,update,%' THEN 0
                   WHEN N',' + ISNULL(ov.Grants, N'') + N',' LIKE N'%,update,%' THEN 1
                   WHEN acc.AccessLevel = N'Manager' THEN 1
                   ELSE 0 END
        FROM app.KeyDeliverable AS kd
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, kd.ProjectId, 0) AS acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, kd.ProjectId, N'key-deliverables') AS cr
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, kd.ProjectId, kd.VisibilityScope) AS vis
        OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, kd.ProjectId, N'key-deliverables') AS ov
        WHERE kd.KeyDeliverableId = @SyncDeliverableId AND kd.IsDeleted = 0
          AND (kd.[Status] IS NULL OR kd.[Status] <> @SyncStatus COLLATE Latin1_General_100_BIN2);

        IF @MayUpdateDeliverable = 1
            EXEC dbo.usp_KeyDeliverable_SetStatus
                 @KeyDeliverableId = @SyncDeliverableId, @Status = @SyncStatus,
                 @RowVer = @SyncRowVer, @ActorUserId = @ActorUserId, @ReturnRow = 0;
    END;

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.BoardCard', @EntityId = @BoardCardId;

    COMMIT;

    SELECT BoardCardId,
           BoardId,
           BoardColumnId,
           BoardSprintId,
           RequirementId,
           KeyDeliverableId,
           Title,
           AssigneeUserId,
           DueDate,
           StoryPoints,
           Color,
           SortKey,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.BoardCard
    WHERE BoardCardId = @BoardCardId;
END;
GO
