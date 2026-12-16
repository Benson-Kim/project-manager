-- usp_LoginAttempt_Record — atomically increment the fixed-window per-IP
-- counter and report whether this attempt is allowed (STANDARDS §4: 5/min/IP).
-- Uses single-key MERGE WITH (HOLDLOCK) and purges expired rows (> 5 min) in
-- a bounded TOP (500) batch outside the hot transaction. Module: auth-and-rbac (#4).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_LoginAttempt_Record
    @IpAddress NVARCHAR(45),
    @Limit     INT = 5
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now         DATETIME2(0) = SYSUTCDATETIME();
    DECLARE @WindowStart DATETIME2(0) = DATEADD(MINUTE, DATEDIFF(MINUTE, 0, @Now), 0);
    DECLARE @Count       INT;
    DECLARE @Counts      TABLE (AttemptCount INT NOT NULL);

    BEGIN TRAN;

    MERGE auth.LoginAttempt WITH (HOLDLOCK) AS target
    USING (SELECT @IpAddress AS IpAddress, @WindowStart AS WindowStartUtc) AS source
        ON target.IpAddress = source.IpAddress
       AND target.WindowStartUtc = source.WindowStartUtc
    WHEN MATCHED THEN
        UPDATE SET AttemptCount = target.AttemptCount + 1
    WHEN NOT MATCHED THEN
        INSERT (IpAddress, WindowStartUtc, AttemptCount)
        VALUES (@IpAddress, @WindowStart, 1)
    OUTPUT inserted.AttemptCount INTO @Counts;

    SELECT TOP (1) @Count = AttemptCount FROM @Counts;

    COMMIT;

    -- Bounded cleanup outside the hot increment lock (backed by IX_LoginAttempt_WindowStartUtc).
    DECLARE @Cutoff DATETIME2(0) = DATEADD(MINUTE, -5, @Now);
    DELETE TOP (500) FROM auth.LoginAttempt WITH (READPAST)
    WHERE WindowStartUtc < @Cutoff;

    DECLARE @RetryAfter INT = DATEDIFF(SECOND, @Now, DATEADD(MINUTE, 1, @WindowStart));
    IF @RetryAfter < 1 SET @RetryAfter = 1;

    SELECT CAST(CASE WHEN @Count <= @Limit THEN 1 ELSE 0 END AS BIT) AS Allowed,
           @Count AS AttemptCount,
           CASE WHEN @Count <= @Limit THEN 0 ELSE @RetryAfter END AS RetryAfterSeconds;
END;
GO
