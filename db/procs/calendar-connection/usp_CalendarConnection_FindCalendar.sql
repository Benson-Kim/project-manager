-- usp_CalendarConnection_FindCalendar — the app calendar the actor's account already has, for a
-- provider whose sign-in is checked by opening that calendar before the connection is saved. No row
-- when the account is new.
-- Access: own rows only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_FindCalendar
    @ActorUserId        INT,
    @Provider           NVARCHAR(20),
    @AccountEmail       NVARCHAR(320),
    @AccountEmailHash   CHAR(64),
    @AccountSubjectHash CHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SELECT CalendarId
    FROM dbo.ufn_CalendarConnection_OfAccount(
        @ActorUserId, @Provider, @AccountSubjectHash, @AccountEmail, @AccountEmailHash);
END;
GO
