-- ufn_BoardCard_IsDone — one row when the live card sits in a column whose kind is "done".
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_BoardCard_IsDone
(
    @BoardCardId INT
)
RETURNS TABLE
AS
RETURN
    SELECT c.BoardCardId
    FROM app.BoardCard AS c
    JOIN app.BoardColumn AS col ON col.BoardColumnId = c.BoardColumnId
    WHERE c.BoardCardId = @BoardCardId AND c.IsDeleted = 0 AND col.Category = 'done';
GO
