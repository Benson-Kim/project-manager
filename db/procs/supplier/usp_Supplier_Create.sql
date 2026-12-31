-- usp_Supplier_Create — insert one app.Supplier row; audits in-transaction; returns the new row.
-- Actor project-scope: @ActorUserId must be an assignee of @ProjectId (FORBIDDEN_ROW 50003).
-- Admin bypass: an Admin actor (role read from auth.User) skips the project-scope check.
-- Dropdown values (ADR-0022): Rating must be live options of their lists (VALIDATION 50004),
--   and are stored as listed.
-- Entity app.Supplier (source: tbl3rdPartySupplier). Module: suppliers (#7).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Supplier_Create
    @ProjectId INT,
    @SupplierName NVARCHAR(255),
    @ContactPerson NVARCHAR(255) = NULL,
    @EmailAddress NVARCHAR(255) = NULL,
    @ContractStartDate DATETIME2 = NULL,
    @ContractEndDate DATETIME2 = NULL,
    @Rating NVARCHAR(255) = NULL,
    @Address NVARCHAR(255) = NULL,
    @ProvinceOrState NVARCHAR(255) = NULL,
    @Country NVARCHAR(255) = NULL,
    @PostalCode NVARCHAR(255) = NULL,
    @City NVARCHAR(255) = NULL,
    @ActorUserId INT,
    @ContactPersonId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @ProjectId IS NULL
        THROW 50004, N'VALIDATION:ProjectId is required', 1;
    IF @SupplierName IS NULL OR LTRIM(RTRIM(@SupplierName)) = N''
        THROW 50004, N'VALIDATION:SupplierName is required', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'suppliers:create', @AllowProjectless = 0;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'supplier.rating', @Label = @Rating OUTPUT;

    IF @ContractEndDate < @ContractStartDate
        THROW 50004, N'VALIDATION:ContractEndDate cannot be before ContractStartDate', 1;

    BEGIN TRAN;

    EXEC internal.usp_Person_AssertPick @PersonId = @ContactPersonId OUTPUT, @Text = @ContactPerson OUTPUT,
         @ActorUserId = @ActorUserId, @KeepText = 1;

    INSERT INTO app.Supplier ([ProjectId], [SupplierName], [ContactPerson], [EmailAddress], [ContractStartDate], [ContractEndDate], [Rating], [Address], [ProvinceOrState], [Country], [PostalCode], [City], CreatedBy, ContactPersonId)
    VALUES (@ProjectId, @SupplierName, @ContactPerson, @EmailAddress, @ContractStartDate, @ContractEndDate, @Rating, @Address, @ProvinceOrState, @Country, @PostalCode, @City, @ActorUserId, @ContactPersonId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.Supplier', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@SupplierName)), 255), N''),
            (SELECT SupplierId, [ProjectId], [SupplierName], [ContactPerson], [EmailAddress], [ContractStartDate], [ContractEndDate], [Rating], [Address], [ProvinceOrState], [Country], [PostalCode], [City]
             FROM app.Supplier WHERE SupplierId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT SupplierId,
           [ProjectId],
           [SupplierName],
           [ContactPerson],
           ContactPersonId,
           [EmailAddress],
           [ContractStartDate],
           [ContractEndDate],
           [Rating],
           [Address],
           [ProvinceOrState],
           [Country],
           [PostalCode],
           [City],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Supplier
    WHERE SupplierId = @Id;
END;
GO
