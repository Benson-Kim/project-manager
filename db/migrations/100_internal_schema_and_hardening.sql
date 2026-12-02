-- 100_internal_schema_and_hardening.sql — isolate internal-only helper procedures into the
-- internal schema (never granted EXECUTE to app_executor), drop retired unguarded scaffold
-- procedures, drop stale dbo copies of moved internal helpers and usp_Licence_Save, and add
-- app.LicenceUserState for per-Windows-user anti-tamper state on shared PCs (ADR-0032).
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF SCHEMA_ID(N'internal') IS NULL EXEC (N'CREATE SCHEMA internal AUTHORIZATION dbo');
GO

-- Retire the 15 unused module #3 scaffold procedures that had no authorization checks.
DROP PROCEDURE IF EXISTS dbo.usp_ExistingSystemInterface_Create;
DROP PROCEDURE IF EXISTS dbo.usp_ExistingSystemInterface_Update;
DROP PROCEDURE IF EXISTS dbo.usp_ExistingSystemInterface_Delete;
DROP PROCEDURE IF EXISTS dbo.usp_ExistingSystemInterface_GetById;
DROP PROCEDURE IF EXISTS dbo.usp_ExistingSystemInterface_List;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceCategory_Create;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceCategory_Update;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceCategory_Delete;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceCategory_GetById;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceCategory_List;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceItem_Create;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceItem_Update;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceItem_Delete;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceItem_GetById;
DROP PROCEDURE IF EXISTS dbo.usp_ItResourceItem_List;
GO

-- Drop old dbo copies of internal helper procedures moved to internal.* and usp_Licence_Save.
DROP PROCEDURE IF EXISTS dbo.usp_FinancialLine_SetAmounts;
DROP PROCEDURE IF EXISTS dbo.usp_Todo_FollowBoardCards;
DROP PROCEDURE IF EXISTS dbo.usp_KeyDeliverable_CascadeDependencies;
DROP PROCEDURE IF EXISTS dbo.usp_KeyDeliverable_RollUp;
DROP PROCEDURE IF EXISTS dbo.usp_Decision_ReplaceImpactedAreas;
DROP PROCEDURE IF EXISTS dbo.usp_Decision_ReplaceStakeholders;
DROP PROCEDURE IF EXISTS dbo.usp_Requirement_ReplaceTraces;
DROP PROCEDURE IF EXISTS dbo.usp_Requirement_ReplaceAllocations;
DROP PROCEDURE IF EXISTS dbo.usp_Project_ReplaceObjectiveAlignment;
DROP PROCEDURE IF EXISTS dbo.usp_Licence_Save;
GO

IF OBJECT_ID(N'app.LicenceUserState', N'U') IS NULL
    CREATE TABLE app.LicenceUserState (
        MachineHash  CHAR(64)       NOT NULL,
        UserKey      NVARCHAR(128)  NOT NULL,
        State        NVARCHAR(MAX)  NOT NULL CONSTRAINT CK_LicenceUserState_Json CHECK (ISJSON(State) = 1),
        UpdatedAtUtc DATETIME2(3)   NOT NULL CONSTRAINT DF_LicenceUserState_UpdatedAtUtc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_LicenceUserState PRIMARY KEY (MachineHash, UserKey)
    );
GO
