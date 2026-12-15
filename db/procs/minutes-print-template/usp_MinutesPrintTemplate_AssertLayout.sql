-- usp_MinutesPrintTemplate_AssertLayout — the one check a saved minutes print layout passes in SQL
-- (ADR-0092), shared by the template writers and usp_Meeting_SetPrintLayout: well-formed JSON of at
-- most 20000 characters whose "version" is the number 1. Every other key (page, header, footer,
-- sections, fields) is checked by the application's layout schema before it is sent here.
-- Internal: runs inside the writers, before their transaction. THROW 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_MinutesPrintTemplate_AssertLayout
    @LayoutJson NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;

    IF @LayoutJson IS NULL OR LEN(@LayoutJson) > 20000 OR ISJSON(@LayoutJson) <> 1
        THROW 50004, N'VALIDATION:The print layout could not be read', 1;

    IF NOT EXISTS (SELECT 1 FROM OPENJSON(@LayoutJson) AS j
                   WHERE j.[key] = N'version' AND j.[type] = 2 AND j.[value] = N'1')
        THROW 50004, N'VALIDATION:This print layout version is not supported', 1;
END;
GO
