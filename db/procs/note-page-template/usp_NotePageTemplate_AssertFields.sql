-- usp_NotePageTemplate_AssertFields — the one check a page template's fields pass in SQL
-- (ADR-0093), shared by Create and Update: a name of 1 to 120 characters, a description of at most
-- 300 and a page title of at most 200 (each trimmed, blank meaning none), one of the page's
-- typefaces and text sizes, and a body of at most 100000 characters. The body was sanitised by the
-- application before it was sent here. The trimmed values come back through the OUTPUT parameters;
-- the callers declare them wider than the columns so that nothing longer is cut short unseen.
-- Internal: runs inside the writers, before their transaction. THROW 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_NotePageTemplate_AssertFields
    @Name        NVARCHAR(400)  OUTPUT,
    @Description NVARCHAR(1000) OUTPUT,
    @Title       NVARCHAR(400)  OUTPUT,
    @FontFamily  NVARCHAR(40),
    @FontSize    NVARCHAR(20),
    @Html        NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;

    SET @Name = NULLIF(LTRIM(RTRIM(@Name)), N'');
    SET @Description = NULLIF(LTRIM(RTRIM(@Description)), N'');
    SET @Title = NULLIF(LTRIM(RTRIM(@Title)), N'');

    IF @Name IS NULL
        THROW 50004, N'VALIDATION:Enter a template name', 1;
    IF LEN(@Name) > 120
        THROW 50004, N'VALIDATION:A template name has at most 120 characters', 1;
    IF LEN(@Description) > 300
        THROW 50004, N'VALIDATION:A template description has at most 300 characters', 1;
    IF LEN(@Title) > 200
        THROW 50004, N'VALIDATION:A page title has at most 200 characters', 1;
    IF @FontFamily IS NULL
       OR @FontFamily NOT IN (N'font-sans', N'font-serif', N'font-mono', N'font-display')
        THROW 50004, N'VALIDATION:Choose one of the page typefaces', 1;
    IF @FontSize IS NULL OR @FontSize NOT IN (N'14px', N'15px', N'16px', N'17px', N'20px')
        THROW 50004, N'VALIDATION:Choose one of the page text sizes', 1;
    IF @Html IS NULL OR LEN(@Html) > 100000
        THROW 50004, N'VALIDATION:A template body has at most 100000 characters', 1;
END;
GO
