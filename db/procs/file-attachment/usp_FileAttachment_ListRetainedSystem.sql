-- usp_FileAttachment_ListRetainedSystem — scheduler-only retained Sha256 list
-- for the internal machine-to-machine orphan file sweep endpoint. No user
-- session exists in that workflow; interactive callers use usp_FileAttachment_ListRetained.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FileAttachment_ListRetainedSystem
    @GraceDays INT = 30
AS
BEGIN
    SET NOCOUNT ON;

    IF @GraceDays IS NULL OR @GraceDays < 1 OR @GraceDays > 3650
        THROW 50004, N'VALIDATION:GraceDays must be between 1 and 3650', 1;

    DECLARE @Cutoff DATETIME2 = DATEADD(DAY, -@GraceDays, SYSUTCDATETIME());

    SELECT DISTINCT fa.Sha256
    FROM app.FileAttachment AS fa
    WHERE fa.Sha256 IS NOT NULL
      AND (
          fa.IsDeleted = 0
          OR fa.DeletedAtUtc IS NULL
          OR fa.DeletedAtUtc >= @Cutoff
      );
END;
GO
