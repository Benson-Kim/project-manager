-- ufn_Person_NameKey — how a typed name is compared with app.Person.NameKey (the same
-- expression, migration 160): spaces tidied, case ignored, accents significant.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Person_NameKey (@Text NVARCHAR(400))
RETURNS TABLE
AS
RETURN
    SELECT NameKey = CAST(LEFT(LTRIM(RTRIM(
        REPLACE(REPLACE(REPLACE(
            REPLACE(REPLACE(REPLACE(REPLACE(@Text COLLATE Latin1_General_100_BIN2,
                NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' '), NCHAR(160), N' '),
            N' ', NCHAR(1) + NCHAR(2)), NCHAR(2) + NCHAR(1), N''), NCHAR(1) + NCHAR(2), N' '))), 255)
        AS NVARCHAR(255)) COLLATE Latin1_General_100_CI_AS;
GO
