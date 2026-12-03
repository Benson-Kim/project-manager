-- The list procs for cross-links and page notes keep only the caller's own rows
-- (CreatedBy = @ActorUserId). Without an index on the owner they read every row of
-- the module and filter, so a busy account made every page open slower.
USE ProjectManager;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CrossLink_Creator' AND object_id = OBJECT_ID(N'app.CrossLink'))
    CREATE INDEX IX_CrossLink_Creator
        ON app.CrossLink (CreatedBy, EndAModule)
        INCLUDE (EndBModule, EndAProjectId, EndBProjectId, EndAEntityId, EndBEntityId)
        WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PageNote_Creator' AND object_id = OBJECT_ID(N'app.PageNote'))
    CREATE INDEX IX_PageNote_Creator
        ON app.PageNote (CreatedBy, ModuleKey)
        INCLUDE (ProjectId, EntityId)
        WHERE IsDeleted = 0;
GO
