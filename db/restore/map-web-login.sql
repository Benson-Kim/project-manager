-- Run against a database that has just been restored, before the app can use it. The web server's
-- database user in a backup belongs to the login of the PC it was made on, so it is made again for
-- this PC's login @login with what provision.ps1 gives it: app_executor and nothing else. A user of
-- that name is dropped first, after its schemas and roles are handed to dbo. A backup from before
-- the role existed gets it. Needs CONTROL on the database only. No USE and no GO.
-- Dropped rather than re-pointed with ALTER USER ... WITH LOGIN: that would keep every role and
-- direct grant the other PC's copy had, and each kind would have to be found and revoked.
IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb')
    THROW 50004, N'VALIDATION:Name the restored database', 1;
IF ISNULL(@login, N'') IN (N'', N'sa', N'dbo', N'guest', N'sys', N'public', N'app_executor')
    THROW 50004, N'VALIDATION:That is not a web login', 1;

SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF DATABASE_PRINCIPAL_ID(N'app_executor') IS NULL
    CREATE ROLE app_executor AUTHORIZATION dbo;
GRANT EXECUTE ON SCHEMA::dbo TO app_executor;

DECLARE @userId int = (SELECT principal_id FROM sys.database_principals WHERE name = @login AND type <> N'R');
DECLARE @sql nvarchar(max) = N'';
IF @userId IS NOT NULL
BEGIN
    SELECT @sql += N'ALTER AUTHORIZATION ON SCHEMA::' + QUOTENAME(name) + N' TO dbo;'
    FROM sys.schemas WHERE principal_id = @userId;
    SELECT @sql += N'ALTER AUTHORIZATION ON ROLE::' + QUOTENAME(name) + N' TO dbo;'
    FROM sys.database_principals WHERE type = N'R' AND owning_principal_id = @userId;
    SET @sql += N'DROP USER ' + QUOTENAME(@login) + N';';
END;

SET @sql += N'CREATE USER ' + QUOTENAME(@login) + N' FOR LOGIN ' + QUOTENAME(@login)
          + N' WITH DEFAULT_SCHEMA = dbo;'
          + N'ALTER ROLE app_executor ADD MEMBER ' + QUOTENAME(@login) + N';';
EXEC (@sql);

COMMIT TRANSACTION;
