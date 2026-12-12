-- ufn_SearchDocument_Text — the plain text the search index keeps for one value (ADR-0091): line
-- breaks and tabs become spaces, runs of spaces collapse to one, the ends are trimmed, and the
-- result is cut to @MaxLength (NULL when nothing is left). With @IsHtml = 1 the value is rich
-- text: its tags are dropped and the common entities decoded, so no markup ever reaches the index.
-- Only the first 4000 characters are read, so the work per value is bounded.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_SearchDocument_Text
(
    @Value     NVARCHAR(MAX),
    @IsHtml    BIT,
    @MaxLength INT
)
RETURNS TABLE
AS
RETURN
    WITH stripped AS (
        SELECT Body = CASE
            WHEN @Value IS NULL THEN NULL
            WHEN @IsHtml = 1 THEN
                (SELECT STRING_AGG(CAST(CASE WHEN CAST(j.[key] AS INT) = 0 THEN j.[value]
                                             ELSE SUBSTRING(j.[value], CHARINDEX(N'>', j.[value]) + 1, 4000)
                                        END AS NVARCHAR(MAX)), N' ')
                        WITHIN GROUP (ORDER BY CAST(j.[key] AS INT))
                 FROM OPENJSON(N'["' + REPLACE(STRING_ESCAPE(LEFT(@Value, 4000), 'json'), N'<', N'","') + N'"]') AS j)
            ELSE LEFT(@Value, 4000)
        END
    ),
    decoded AS (
        SELECT Body = CASE WHEN @IsHtml = 1
                           THEN REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(s.Body,
                                    N'&nbsp;', N' '), N'&lt;', N'<'), N'&gt;', N'>'), N'&quot;', N'"'),
                                    N'&#39;', N''''), N'&amp;', N'&')
                           ELSE s.Body END
        FROM stripped AS s
    ),
    spaced AS (
        SELECT Body = REPLACE(REPLACE(REPLACE(d.Body, NCHAR(13), N' '), NCHAR(10), N' '), NCHAR(9), N' ')
        FROM decoded AS d
    )
    SELECT [Text] = CAST(NULLIF(LEFT(LTRIM(RTRIM(
               REPLACE(REPLACE(REPLACE(sp.Body, N'  ', N' ' + NCHAR(1)), NCHAR(1) + N' ', N''), NCHAR(1), N''))),
               @MaxLength), N'') AS NVARCHAR(1000))
    FROM spaced AS sp;
GO
