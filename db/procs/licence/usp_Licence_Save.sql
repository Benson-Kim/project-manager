-- usp_Licence_Save — stores machine-wide licence/check-in state in app.LicenceState and
-- per-Windows-user time-mark/usage state in app.LicenceUserState (internal schema: not
-- executable by app_executor / pm_web). Older time marks are refused.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Licence_Save
    @MachineHash      CHAR(64),
    @State            NVARCHAR(MAX),
    @UserKey          NVARCHAR(128) = NULL,
    @UserState        NVARCHAR(MAX) = NULL,
    @ForceUserReplace BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF ISJSON(@State) <> 1
        THROW 50004, N'VALIDATION:State must be valid JSON', 1;
    IF @UserState IS NOT NULL AND ISJSON(@UserState) <> 1
        THROW 50004, N'VALIDATION:UserState must be valid JSON', 1;

    BEGIN TRANSACTION;

    IF @UserState IS NULL
    BEGIN
        DECLARE @NewMark BIGINT = ISNULL(TRY_CONVERT(BIGINT, JSON_VALUE(@State, '$.mark.at')), -1);
        IF EXISTS (SELECT 1 FROM app.LicenceState WITH (UPDLOCK, SERIALIZABLE)
                    WHERE MachineHash = @MachineHash
                      AND ISNULL(TRY_CONVERT(BIGINT, JSON_VALUE(State, '$.mark.at')), -1) > @NewMark)
        BEGIN
            COMMIT;
            RETURN;
        END;
    END;

    UPDATE app.LicenceState WITH (UPDLOCK, SERIALIZABLE)
       SET State = @State, UpdatedAt = SYSUTCDATETIME()
     WHERE MachineHash = @MachineHash;
    IF @@ROWCOUNT = 0
        INSERT app.LicenceState (MachineHash, State) VALUES (@MachineHash, @State);

    IF @UserKey IS NOT NULL AND @UserState IS NOT NULL
    BEGIN
        DECLARE @NewUserMark BIGINT = ISNULL(TRY_CONVERT(BIGINT, JSON_VALUE(@UserState, '$.mark.at')), -1);
        IF @ForceUserReplace = 1
           OR NOT EXISTS (
               SELECT 1 FROM app.LicenceUserState WITH (UPDLOCK, SERIALIZABLE)
                WHERE MachineHash = @MachineHash
                  AND UserKey = @UserKey
                  AND ISNULL(TRY_CONVERT(BIGINT, JSON_VALUE(State, '$.mark.at')), -1) > @NewUserMark
           )
        BEGIN
            UPDATE app.LicenceUserState WITH (UPDLOCK, SERIALIZABLE)
               SET State = @UserState, UpdatedAtUtc = SYSUTCDATETIME()
             WHERE MachineHash = @MachineHash AND UserKey = @UserKey;
            IF @@ROWCOUNT = 0
                INSERT app.LicenceUserState (MachineHash, UserKey, State)
                VALUES (@MachineHash, @UserKey, @UserState);
        END;
    END;

    COMMIT;
END;
GO
