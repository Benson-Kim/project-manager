-- usp_DailyActivity_AssertTimeLinks - checks the time an activity logs and what it was spent on,
-- inside usp_DailyActivity_Create / _Update's transaction, after their access check (VALIDATION
-- 50004):
--   @TimeSpent hours, 0 to 9,999.99 with at most two decimals; @HourlyRateSnapshot 0 to
--     9,999,999,999.99 with at most two decimals.
--   @KeyDeliverableId, @BoardCardId, @FinancialLineId: a live WBS item, a live card on a live board,
--     a live line of a live financial, each of @ProjectId and readable by the actor there
--     (ufn_Permission_CanRead, and ufn_Visibility_CanSee for the WBS item). A project-less activity
--     links nothing.
--   A link equal to the one the activity already has (@Current*) and @ProjectId unchanged
--     (@KeepCurrent = 1) is kept without these checks, so a record stays editable after what it
--     points at was deleted or hidden from the editor.
-- Refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_DailyActivity_AssertTimeLinks
    @ProjectId               INT,
    @ActorUserId             INT,
    @TimeSpent               DECIMAL(38,10),
    @HourlyRateSnapshot      DECIMAL(38,10),
    @KeyDeliverableId        INT,
    @BoardCardId             INT,
    @FinancialLineId         INT,
    @KeepCurrent             BIT = 0,
    @CurrentKeyDeliverableId INT = NULL,
    @CurrentBoardCardId      INT = NULL,
    @CurrentFinancialLineId  INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF @@TRANCOUNT = 0
        THROW 50999, N'INTERNAL:usp_DailyActivity_AssertTimeLinks runs inside a transaction', 1;

    IF @TimeSpent IS NOT NULL
       AND (@TimeSpent NOT BETWEEN 0 AND 9999.99 OR @TimeSpent <> ROUND(@TimeSpent, 2))
        THROW 50004, N'VALIDATION:Time spent must be 0 to 9,999.99 hours with at most two decimals', 1;
    IF @HourlyRateSnapshot IS NOT NULL
       AND (@HourlyRateSnapshot NOT BETWEEN 0 AND 9999999999.99
            OR @HourlyRateSnapshot <> ROUND(@HourlyRateSnapshot, 2))
        THROW 50004, N'VALIDATION:The hourly rate must be 0 to 9,999,999,999.99 with at most two decimals', 1;

    IF @ProjectId IS NULL
    BEGIN
        IF @KeyDeliverableId IS NOT NULL OR @BoardCardId IS NOT NULL OR @FinancialLineId IS NOT NULL
            THROW 50004, N'VALIDATION:An activity without a project cannot link to project records', 1;
        RETURN;
    END;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF @KeyDeliverableId IS NOT NULL
       AND NOT (@KeepCurrent = 1 AND @KeyDeliverableId = @CurrentKeyDeliverableId)
       AND NOT EXISTS (
           SELECT 1
           FROM app.KeyDeliverable AS k
           CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables') AS cr
           CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, k.VisibilityScope) AS v
           WHERE k.KeyDeliverableId = @KeyDeliverableId AND k.ProjectId = @ProjectId
             AND k.IsDeleted = 0 AND cr.CanRead = 1 AND v.CanSee = 1)
        THROW 50004, N'VALIDATION:The WBS item does not belong to this project', 1;

    IF @BoardCardId IS NOT NULL
       AND NOT (@KeepCurrent = 1 AND @BoardCardId = @CurrentBoardCardId)
       AND NOT EXISTS (
           SELECT 1
           FROM app.BoardCard AS c
           JOIN app.Board AS b ON b.BoardId = c.BoardId
           CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'boards') AS cr
           WHERE c.BoardCardId = @BoardCardId AND b.ProjectId = @ProjectId
             AND c.IsDeleted = 0 AND b.IsDeleted = 0 AND cr.CanRead = 1)
        THROW 50004, N'VALIDATION:The board card does not belong to this project', 1;

    IF @FinancialLineId IS NOT NULL
       AND NOT (@KeepCurrent = 1 AND @FinancialLineId = @CurrentFinancialLineId)
       AND NOT EXISTS (
           SELECT 1
           FROM app.FinancialLine AS l
           JOIN app.Financial AS f ON f.FinancialId = l.FinancialId
           CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financials') AS cr
           WHERE l.FinancialLineId = @FinancialLineId AND f.ProjectId = @ProjectId
             AND l.IsDeleted = 0 AND f.IsDeleted = 0 AND cr.CanRead = 1)
        THROW 50004, N'VALIDATION:The budget line does not belong to this project', 1;
END;
GO
