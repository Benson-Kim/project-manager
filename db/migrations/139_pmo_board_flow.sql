-- 139_pmo_board_flow.sql — how work flows across a board, and an opt-in link from a board's columns
-- to the status of the work items its cards carry (ADR-0092):
--   1. app.BoardCard gains StartedAtUtc (when the card first left the board's first column) and
--      CompletedAtUtc (when it entered the board's last column; cleared when it leaves it again).
--      Cards that existed before this migration have neither: their flow is counted from creation.
--   2. app.BoardCardTransition: one row per move of a card from one column to another, so lead
--      time, cycle time and throughput can be read back. Never edited; removed only with its card's
--      board history, which nothing deletes today.
--   3. app.Board gains SyncDeliverableStatus (off by default) and app.BoardColumn gains
--      MappedDeliverableStatus: when a board syncs and a card moves into a mapped column, the work
--      item the card carries takes that status, if the person moving it may change work items.
--      The status is a label of the 'key-deliverable.status' dropdown list, which administrators
--      can extend and rename, so it is checked against the live list by the procedure that sets it
--      and followed by the list's rename cascade, not fixed in a CHECK here.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. app.BoardCard flow stamps
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.BoardCard', N'StartedAtUtc') IS NULL
BEGIN
    ALTER TABLE app.BoardCard
        ADD StartedAtUtc DATETIME2 NULL;
END;
GO

IF COL_LENGTH(N'app.BoardCard', N'CompletedAtUtc') IS NULL
BEGIN
    ALTER TABLE app.BoardCard
        ADD CompletedAtUtc DATETIME2 NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_BoardCard_Completed' AND object_id = OBJECT_ID(N'app.BoardCard')
)
    CREATE INDEX IX_BoardCard_Completed
        ON app.BoardCard (BoardId, CompletedAtUtc)
        INCLUDE (StartedAtUtc, CreatedAtUtc, BoardSprintId, StoryPoints)
        WHERE IsDeleted = 0 AND CompletedAtUtc IS NOT NULL;
GO

-- ---------------------------------------------------------------------------
-- 2. app.BoardCardTransition
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.BoardCardTransition', N'U') IS NULL
BEGIN
    CREATE TABLE app.BoardCardTransition (
        BoardCardTransitionId BIGINT    IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_BoardCardTransition PRIMARY KEY,
        BoardCardId           INT       NOT NULL
            CONSTRAINT FK_BoardCardTransition_Card REFERENCES app.BoardCard (BoardCardId),
        FromColumnId          INT       NULL
            CONSTRAINT FK_BoardCardTransition_FromColumn REFERENCES app.BoardColumn (BoardColumnId),
        ToColumnId            INT       NOT NULL
            CONSTRAINT FK_BoardCardTransition_ToColumn REFERENCES app.BoardColumn (BoardColumnId),
        MovedBy               INT       NOT NULL
            CONSTRAINT FK_BoardCardTransition_MovedBy REFERENCES auth.[User] (UserId),
        MovedAtUtc            DATETIME2 NOT NULL
            CONSTRAINT DF_BoardCardTransition_MovedAtUtc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_BoardCardTransition_Moved
            CHECK (FromColumnId IS NULL OR FromColumnId <> ToColumnId)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_BoardCardTransition_Card' AND object_id = OBJECT_ID(N'app.BoardCardTransition')
)
    CREATE INDEX IX_BoardCardTransition_Card
        ON app.BoardCardTransition (BoardCardId, MovedAtUtc)
        INCLUDE (FromColumnId, ToColumnId);
GO

-- ---------------------------------------------------------------------------
-- 3. Opt-in status sync
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.Board', N'SyncDeliverableStatus') IS NULL
BEGIN
    ALTER TABLE app.Board
        ADD SyncDeliverableStatus BIT NOT NULL
            CONSTRAINT DF_Board_SyncDeliverableStatus DEFAULT 0;
END;
GO

IF COL_LENGTH(N'app.BoardColumn', N'MappedDeliverableStatus') IS NULL
BEGIN
    ALTER TABLE app.BoardColumn
        ADD MappedDeliverableStatus NVARCHAR(255) NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_BoardColumn_MappedDeliverableStatus'
      AND parent_object_id = OBJECT_ID(N'app.BoardColumn')
)
BEGIN
    ALTER TABLE app.BoardColumn WITH CHECK
        ADD CONSTRAINT CK_BoardColumn_MappedDeliverableStatus
            CHECK (MappedDeliverableStatus IS NULL OR LEN(LTRIM(RTRIM(MappedDeliverableStatus))) > 0);
END;
GO
