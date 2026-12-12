-- usp_NonWorkingDay_AssertOwner — who may mark or clear one person's days away (ADR-0090): the
-- one rule is dbo.ufn_Person_CanSetTimeOff (the person themself, an Admin, or a Manager of a live
-- project that person is on). Anyone else: THROW 50003.
-- Internal: runs inside usp_NonWorkingDay_Create and usp_NonWorkingDay_Delete.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_NonWorkingDay_AssertOwner
    @ActorUserId INT,
    @ActorRole   NVARCHAR(50),
    @PersonId    INT
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM dbo.ufn_Person_CanSetTimeOff(@ActorRole, @ActorUserId, @PersonId)
                   WHERE CanSet = 1)
        THROW 50003, N'FORBIDDEN_ROW:Only that person, their project manager or an administrator can change their days away', 1;
END;
GO
