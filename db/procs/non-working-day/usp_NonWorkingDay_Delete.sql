-- usp_NonWorkingDay_Delete — takes one day's mark off the calendar. Soft delete, guarded by
--   RowVer so two windows cannot undo each other silently.
-- A vacation day or a day off is one person's: that person, an Admin, or a Manager of a project
--   the person is on may drop it (internal.usp_NonWorkingDay_AssertOwner, ADR-0090). A statutory
--   holiday is app-wide, so only an administrator can drop one, as only an administrator can set one.
-- THROW 50001 NOT_FOUND. THROW 50002 CONCURRENCY. THROW 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NonWorkingDay_Delete
    @NonWorkingDayId INT,
    @RowVer          BIGINT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @OwnerUserId INT, @OwnerPersonId INT, @Found BIT = 0;
    SELECT @OwnerUserId = UserId, @OwnerPersonId = PersonId, @Found = 1
    FROM app.NonWorkingDay
    WHERE NonWorkingDayId = @NonWorkingDayId AND IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:That day is no longer on the calendar', 1;

    IF @OwnerPersonId IS NULL AND @OwnerUserId IS NULL AND @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:Only administrators can remove a statutory holiday', 1;

    IF @OwnerPersonId IS NOT NULL
        EXEC internal.usp_NonWorkingDay_AssertOwner
             @ActorUserId = @ActorUserId, @ActorRole = @ActorRole, @PersonId = @OwnerPersonId;
    ELSE IF @OwnerUserId IS NOT NULL AND @OwnerUserId <> @ActorUserId AND @ActorRole <> N'Admin'
        THROW 50003, N'FORBIDDEN_ROW:That day belongs to someone else', 1;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT d.NonWorkingDayId, d.UserId, d.PersonId, d.[Date], d.DayKind, d.Icon, d.Note
         FROM app.NonWorkingDay d
         WHERE d.NonWorkingDayId = @NonWorkingDayId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    UPDATE app.NonWorkingDay
    SET IsDeleted = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy = @ActorUserId,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy = @ActorUserId
    WHERE NonWorkingDayId = @NonWorkingDayId
      AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK;
        IF EXISTS (SELECT 1 FROM app.NonWorkingDay
                   WHERE NonWorkingDayId = @NonWorkingDayId AND IsDeleted = 0)
            THROW 50002, N'CONCURRENCY:That day changed in another window. Open it again', 1;
        THROW 50001, N'NOT_FOUND:That day is no longer on the calendar', 1;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.NonWorkingDay',
            CAST(@NonWorkingDayId AS NVARCHAR(64)), @Before);

    COMMIT;

    SELECT @NonWorkingDayId AS NonWorkingDayId;
END;
GO
