-- usp_CalendarConnection_RecordSync — store the result of one sync of the actor's connection: the
-- provider's new change token, the outcome, a rotated refresh token when the provider sent one, the
-- calendar the sync wrote to, and the person's time zone when the sync ran from their own request and it has changed.
-- @LastError replaces what was there: NULL after a clean sync, a note after one that left something out.
-- @LastErrorKind says what kind of problem that note is.
-- @LinksBefore drops the links of occurrences before that day, so they do not pile up for ever; an
-- occurrence moved to that day or later keeps its link. Their events stay in the calendar as history.
-- @RowVer guards against two syncs of the same account overwriting each other's change token.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50002 CONFLICT.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_RecordSync
    @ActorUserId           INT,
    @CalendarConnectionId  INT,
    @RowVer                BINARY(8),
    @SyncToken             NVARCHAR(MAX),
    @Status                NVARCHAR(20),
    @LastError             NVARCHAR(400) = NULL,
    @EncryptedRefreshToken VARBINARY(4000) = NULL,
    @TimeZone              NVARCHAR(64) = NULL,
    @CalendarId            NVARCHAR(1024) = NULL,
    @LinksBefore           DATE = NULL,
    @LastErrorKind         NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Status NOT IN (N'active', N'error', N'reconnect')
        THROW 50004, N'VALIDATION:Unknown sync status', 1;
    IF @TimeZone IS NOT NULL AND (LEN(@TimeZone) = 0 OR @TimeZone LIKE N'%[^-A-Za-z0-9_+/]%')
        THROW 50004, N'VALIDATION:The time zone is not recognised', 1;

    BEGIN TRAN;

    DECLARE @OwnerId INT, @CurrentRowVer BINARY(8);
    SELECT @OwnerId = UserId, @CurrentRowVer = RowVer
    FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
    WHERE CalendarConnectionId = @CalendarConnectionId;

    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar connection not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only sync your own calendar', 1;
    IF @CurrentRowVer <> @RowVer
        THROW 50002, N'CONFLICT:The calendar was synced at the same time', 1;

    UPDATE app.CalendarConnection
    SET SyncToken = CASE WHEN @Status = N'active' THEN @SyncToken ELSE SyncToken END,
        LastSyncUtc = CASE WHEN @Status = N'active' THEN SYSUTCDATETIME() ELSE LastSyncUtc END,
        LastAttemptUtc = SYSUTCDATETIME(),
        Status = @Status,
        FailedAttempts = CASE WHEN @Status = N'active' THEN 0 ELSE FailedAttempts END,
        LastError = LEFT(@LastError, 400),
        LastErrorKind = @LastErrorKind,
        EncryptedRefreshToken = COALESCE(@EncryptedRefreshToken, EncryptedRefreshToken),
        TimeZone = COALESCE(@TimeZone, TimeZone),
        CalendarId = COALESCE(@CalendarId, CalendarId)
    WHERE CalendarConnectionId = @CalendarConnectionId;

    IF @Status = N'active' AND @LinksBefore IS NOT NULL
        DELETE l
        FROM app.CalendarEventLink AS l
        WHERE l.CalendarConnectionId = @CalendarConnectionId
          AND l.OccursAt < @LinksBefore
          AND NOT EXISTS (SELECT 1 FROM app.TodoOccurrence AS o
                          WHERE o.TodoItemId = l.TodoItemId AND o.OccursAt = l.OccursAt
                            AND o.MovedTo >= @LinksBefore);

    COMMIT;
END;
GO
