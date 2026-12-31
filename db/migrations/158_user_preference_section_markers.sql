-- 158_user_preference_section_markers.sql — whether the project menu shows its page markers.
-- On by default. Same table and exemptions as migration 059.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.UserPreference', N'ShowSectionMarkers') IS NULL
BEGIN
    ALTER TABLE app.UserPreference ADD
        ShowSectionMarkers BIT NOT NULL
            CONSTRAINT DF_UserPreference_ShowSectionMarkers DEFAULT 1;
END;
GO
