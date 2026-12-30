-- usp_Supplier_Update — full-row update with atomic rowversion concurrency (50002 CONFLICT),
--   actor project-scope guard (50003 FORBIDDEN_ROW), and in-transaction audit.
-- RowVer is included in the UPDATE predicate (not pre-checked) to eliminate the TOCTOU race
--   where two requests pass the pre-check before either write completes.
-- Row-level access: the actor needs Manager on the row's project (dbo.usp_Project_AssertAccess,
--   ADR-0021; FORBIDDEN_ROW 50003). Admins hold Manager everywhere.
-- The project key is immutable: @ProjectId is accepted but ignored (DB standard).
-- Dropdown values (ADR-0022): Rating must be live options of their lists, or unchanged (VALIDATION 50004),
--   and are stored as listed.
-- Entity app.Supplier (source: tbl3rdPartySupplier). Module: suppliers (#7).
-- Dates in order (VALIDATION 50004) only when one of the pair changes: a record saved with them
--   inverted before the rule existed can still be edited without rewriting its history.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Supplier_Update
    @SupplierId INT,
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
    @RowVer BIGINT,
    @ActorUserId INT,
    @ContactPersonId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    -- Verify the row exists (NOT_FOUND) before entering the transaction so we
    -- give a useful error even when RowVer is stale.
    DECLARE @RowProjectId INT, @CurrentRating NVARCHAR(255),
            @CurrentContractStart DATETIME2, @CurrentContractEnd DATETIME2;
    SELECT @RowProjectId = ProjectId, @CurrentRating = Rating,
           @CurrentContractStart = ContractStartDate, @CurrentContractEnd = ContractEndDate
    FROM app.Supplier WHERE SupplierId = @SupplierId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Supplier not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'suppliers:update', @AllowProjectless = 0;
    SET @ProjectId = @RowProjectId;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'supplier.rating', @Label = @Rating OUTPUT,
         @CurrentLabel = @CurrentRating;

    IF @ContractEndDate < @ContractStartDate
       AND (@CurrentContractStart IS NULL OR @CurrentContractEnd IS NULL
            OR CAST(@ContractStartDate AS DATE) <> CAST(@CurrentContractStart AS DATE)
            OR CAST(@ContractEndDate AS DATE) <> CAST(@CurrentContractEnd AS DATE))
        THROW 50004, N'VALIDATION:ContractEndDate cannot be before ContractStartDate', 1;

    BEGIN TRAN;

    DECLARE @OldContactPersonId INT, @OldContactPerson NVARCHAR(255);
    SELECT @OldContactPersonId = ContactPersonId, @OldContactPerson = [ContactPerson]
    FROM app.Supplier WHERE SupplierId = @SupplierId;
    EXEC internal.usp_Person_AssertPick @PersonId = @ContactPersonId OUTPUT, @Text = @ContactPerson OUTPUT,
         @ActorUserId = @ActorUserId, @StoredPersonId = @OldContactPersonId, @StoredText = @OldContactPerson, @KeepText = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT SupplierId, [ProjectId], [SupplierName], [ContactPerson], [EmailAddress], [ContractStartDate], [ContractEndDate], [Rating], [Address], [ProvinceOrState], [Country], [PostalCode], [City]
         FROM app.Supplier WHERE SupplierId = @SupplierId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    -- Atomic update: RowVer in the WHERE predicate eliminates the TOCTOU window.
    -- If @@ROWCOUNT = 0 the row was modified concurrently (or disappeared).
    UPDATE app.Supplier SET
        [ProjectId] = @ProjectId,
        [SupplierName] = @SupplierName,
        [ContactPerson] = @ContactPerson,
        ContactPersonId = @ContactPersonId,
        [EmailAddress] = @EmailAddress,
        [ContractStartDate] = @ContractStartDate,
        [ContractEndDate] = @ContractEndDate,
        [Rating] = @Rating,
        [Address] = @Address,
        [ProvinceOrState] = @ProvinceOrState,
        [Country] = @Country,
        [PostalCode] = @PostalCode,
        [City] = @City,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE SupplierId = @SupplierId
      AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Supplier was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @RowProjectId, N'Update', N'app.Supplier', CAST(@SupplierId AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@SupplierName)), 255), N''),
            @Before,
            (SELECT SupplierId, [ProjectId], [SupplierName], [ContactPerson], [EmailAddress], [ContractStartDate], [ContractEndDate], [Rating], [Address], [ProvinceOrState], [Country], [PostalCode], [City]
             FROM app.Supplier WHERE SupplierId = @SupplierId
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
    WHERE SupplierId = @SupplierId;
END;
GO
