-- usp_CalendarConnection_SetCalendar — keep the app calendar a sync just made, before anything is
-- written to it, so a sync cut short never makes a second one. The change token and the event links
-- belonged to the calendar before it and go. Answers with the new RowVer, for the rest of the sync.
-- @RowVer: another sync of the account that finished first stands.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50002 CONFLICT.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_SetCalendar
    @ActorUserId          INT,
    @CalendarConnectionId INT,
    @RowVer               BINARY(8),
    @CalendarId           NVARCHAR(1024)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF NULLIF(LTRIM(RTRIM(@CalendarId)), N'') IS NULL
        THROW 50004, N'VALIDATION:A calendar is needed', 1;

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

    DELETE FROM app.CalendarEventLink WHERE CalendarConnectionId = @CalendarConnectionId;

    UPDATE app.CalendarConnection
    SET CalendarId = @CalendarId, SyncToken = NULL
    WHERE CalendarConnectionId = @CalendarConnectionId;

    COMMIT;

    SELECT RowVer FROM app.CalendarConnection WHERE CalendarConnectionId = @CalendarConnectionId;
END;
GO
