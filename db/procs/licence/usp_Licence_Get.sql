-- usp_Licence_Get — the mirrored licence state of one PC (plus per-user state on shared PCs).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Licence_Get
    @MachineHash CHAR(64),
    @UserKey     NVARCHAR(128) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.State,
           u.State AS UserState
    FROM app.LicenceState AS s
    LEFT JOIN app.LicenceUserState AS u
        ON @UserKey IS NOT NULL
       AND u.MachineHash = s.MachineHash
       AND u.UserKey = @UserKey
    WHERE s.MachineHash = @MachineHash;
END;
GO
