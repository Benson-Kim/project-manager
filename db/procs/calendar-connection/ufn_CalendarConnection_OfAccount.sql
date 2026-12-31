-- ufn_CalendarConnection_OfAccount — which of a person's rows for a provider belongs to the account
-- that signed in, disconnected or not. The same subject is the same account. Otherwise the address
-- decides while either side has no subject, and on a connected row whose hashes were made with
-- another key, where subjects cannot be compared. A disconnected row holds no address, only its hash.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_CalendarConnection_OfAccount(
    @UserId             INT,
    @Provider           NVARCHAR(20),
    @AccountSubjectHash CHAR(64),
    @AccountEmail       NVARCHAR(320),
    @AccountEmailHash   CHAR(64))
RETURNS TABLE
AS
RETURN
    SELECT TOP (1) c.CalendarConnectionId, c.CalendarId
    FROM app.CalendarConnection AS c
    WHERE c.UserId = @UserId
      AND c.Provider = @Provider
      AND (c.AccountSubjectHash = @AccountSubjectHash
           OR ((@AccountSubjectHash IS NULL OR c.AccountSubjectHash IS NULL
                OR (c.[Status] <> N'disconnected' AND c.AccountEmailHash <> @AccountEmailHash))
               AND (c.AccountEmail = @AccountEmail OR c.AccountEmailHash = @AccountEmailHash)))
    ORDER BY CASE WHEN c.AccountSubjectHash = @AccountSubjectHash THEN 0 ELSE 1 END,
             CASE WHEN c.[Status] <> N'disconnected' THEN 0 ELSE 1 END,
             c.CalendarConnectionId DESC;
GO
