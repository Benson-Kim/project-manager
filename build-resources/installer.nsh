; Modulus - NSIS hooks (included via electron-builder.config.cjs: nsis.include).
;
; The app is installed per user (%LOCALAPPDATA%\Programs\Modulus), so
; installing it and every later update need no administrator rights. Only the
; database engine (a machine-wide SQL Server service) needs them, once per PC:
; the installer launches 64-bit PowerShell from Sysnative running build-time-baked
; script code, verifies setup files against build-time SHA-256 hashes inside an
; Admin-only GUID temp directory, and runs the verified copy elevated.
;
; NOTE: the electron-builder NSIS stub is 32-bit. A 32-bit PowerShell would
; write SQL Server's registry settings into WOW6432Node where the 64-bit engine
; never reads them, so we launch the 64-bit PowerShell through Sysnative.

!include "${BUILD_RESOURCES_DIR}\..\build\nsis-setup-hashes.nsh"

!ifndef BUILD_UNINSTALLER
  !define MUI_FINISHPAGE_TITLE "Installation complete"
  !define MUI_FINISHPAGE_TEXT "Click Finish to close Setup."
!endif

!if "${PRODUCT_NAME}" == "Modulus Beta"
  !define PM_BETA
  !define PM_DATA_FOLDER "Modulus Beta"
  !define PM_SETUP_ARGS " -Beta"
!else
  !define PM_DATA_FOLDER "Modulus"
  !define PM_SETUP_ARGS ""
!endif

!macro customPageAfterChangeDir
  !define MUI_PAGE_HEADER_SUBTEXT "This can take a few minutes."
!macroend

!macro customHeader
  BrandingText "Version ${VERSION}"
!macroend

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro PM_RunVerifiedElevated MODE TARGET_DIR
  System::Call 'Kernel32::SetEnvironmentVariable(t "PM_NSIS_INSTDIR", t "$INSTDIR")'
  System::Call 'Kernel32::SetEnvironmentVariable(t "PM_NSIS_TARGET_DIR", t "${TARGET_DIR}")'
  StrCpy $R5 `$$ErrorActionPreference='Stop'; $$sys=[Environment]::GetFolderPath('System'); $$win=[Environment]::GetFolderPath('Windows'); $$env:PSModulePath=Join-Path $$sys 'WindowsPowerShell\v1.0\Modules'; $$env:PATH=$$sys+';'+$$win; $$i64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($$env:PM_NSIS_INSTDIR)); $$t64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$$env:PM_NSIS_TARGET_DIR)); $$u=[string][Security.Principal.WindowsIdentity]::GetCurrent().User.Value; if ($$u -notmatch '^S-1-5-21(-\d+){4}$$' -or [uint64]($$u -split '-')[-1] -lt 1000) { $$u='' }; $$s=@('$$ErrorActionPreference = ''Stop''', '$$sys = [Environment]::GetFolderPath(''System'')', '$$win = [Environment]::GetFolderPath(''Windows'')', '$$env:PSModulePath = Join-Path $$sys ''WindowsPowerShell\v1.0\Modules''', '$$env:PATH = $$sys + '';'' + $$win', '$$ps = Join-Path $$sys ''WindowsPowerShell\v1.0\powershell.exe''', ('$$inst = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('''+$$i64+'''))'), ('$$targ = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('''+$$t64+'''))'), ('$$user = '''+$$u+''''), '$$code = 1', '$$work = $$null', 'function Copy-Verified([string] $$src, [string] $$name, [string] $$sha, [long] $$max) { if (-not (Test-Path -LiteralPath $$src -PathType Leaf)) { return ''absent'' }; if (([IO.File]::GetAttributes($$src) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { return ''mismatch'' }; $$dst = Join-Path $$work $$name; $$buf = New-Object byte[] 65536; $$tot = [long]0; $$in=$$null; $$out=$$null; $$h=$$null; $$ok=$$false; try { $$in=[IO.File]::Open($$src,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read); $$out=[IO.File]::Open($$dst,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None); $$h=[Security.Cryptography.SHA256]::Create(); while(($$n=$$in.Read($$buf,0,$$buf.Length)) -gt 0){ $$tot+=$$n; if($$tot -gt $$max){ return ''mismatch'' }; [void]$$h.TransformBlock($$buf,0,$$n,$$null,0); $$out.Write($$buf,0,$$n) }; [void]$$h.TransformFinalBlock($$buf,0,0); $$ok = (([BitConverter]::ToString($$h.Hash) -replace ''-'','''') -ieq $$sha) } finally { if($$out){$$out.Dispose()}; if($$in){$$in.Dispose()}; if($$h){$$h.Dispose()}; if(-not $$ok -and (Test-Path -LiteralPath $$dst)){ Remove-Item -LiteralPath $$dst -Force -ErrorAction SilentlyContinue } }; if(-not $$ok){ return ''mismatch'' }; return ''ok'' }', 'try {', '  $$acl = New-Object System.Security.AccessControl.DirectorySecurity', '  $$acl.SetAccessRuleProtection($$true, $$false)', '  $$acl.SetOwner((New-Object System.Security.Principal.SecurityIdentifier(''S-1-5-32-544'')))', '  foreach ($$sid in @(''S-1-5-18'', ''S-1-5-32-544'')) { $$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule((New-Object System.Security.Principal.SecurityIdentifier($$sid)), ''FullControl'', ''ContainerInherit, ObjectInherit'', ''None'', ''Allow''))) }', '  $$work = Join-Path (Join-Path $$win ''Temp'') (''ModulusSetup-'' + [guid]::NewGuid().ToString(''N''))', '  if ([IO.Directory]::Exists($$work) -or [IO.File]::Exists($$work)) { throw ''Exists'' }', '  [void][IO.Directory]::CreateDirectory($$work, $$acl)', '  if (([IO.File]::GetAttributes($$work) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw ''Reparse'' }'`
  !if "${MODE}" == "remove"
    StrCpy $R5 `$R5, '  if ((Copy-Verified (Join-Path $$inst ''resources\setup\remove-all-users-install.ps1'') ''remove-all-users-install.ps1'' ''${PM_REMOVE_OLD_SHA256}'' 2097152) -ne ''ok'') { $$code = 21 } else {', '    & $$ps -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $$work ''remove-all-users-install.ps1'') -RequireElevated -InstallDir $$targ', '    $$code = $$LASTEXITCODE', '  }'`
  !else
    StrCpy $R5 `$R5, '  $$psStatus = Copy-Verified (Join-Path $$inst ''resources\setup\provision.ps1'') ''provision.ps1'' ''${PM_PROVISION_SHA256}'' 2097152', '  $$sqlStatus = Copy-Verified (Join-Path $$inst ''resources\sql-express\SQLEXPR_x64_ENU.exe'') ''SQLEXPR_x64_ENU.exe'' ''${PM_SQL_MEDIA_SHA256}'' 629145600'`
    !ifdef PM_PUBLISHER_CER_SHA256
      StrCpy $R5 `$R5, '  $$cerStatus = Copy-Verified (Join-Path $$inst ''resources\setup\publisher.cer'') ''publisher.cer'' ''${PM_PUBLISHER_CER_SHA256}'' 65536', '  if ($$psStatus -ne ''ok'' -or $$sqlStatus -eq ''mismatch'' -or $$cerStatus -ne ''ok'') { $$code = 21 } else {'`
    !else
      StrCpy $R5 `$R5, '  if ($$psStatus -ne ''ok'' -or $$sqlStatus -eq ''mismatch'') { $$code = 21 } else {'`
    !endif
    StrCpy $R5 `$R5, '    $$args = @(''-NoProfile'', ''-NonInteractive'', ''-ExecutionPolicy'', ''Bypass'', ''-File'', (Join-Path $$work ''provision.ps1''), ''-RequireElevated'')'`
    !ifdef PM_PUBLISHER_CER_SHA256
      StrCpy $R5 `$R5, '    $$args += @(''-ExpectedCertSha256'', ''${PM_PUBLISHER_CER_SHA256}'')'`
    !endif
    !ifdef PM_BETA
      StrCpy $R5 `$R5, '    $$args += ''-Beta'''`
    !endif
    ; The user running this installer can read machine.json from their first launch: the group
    ; membership provisioning gives them only reaches their token at their next sign-in.
    StrCpy $R5 `$R5, '    if ($$user) { $$args += @(''-ApproveUserSid'', $$user) }'`
    StrCpy $R5 `$R5, '    if ($$sqlStatus -eq ''ok'') { $$args += @(''-SqlInstaller'', (Join-Path $$work ''SQLEXPR_x64_ENU.exe''), ''-ExpectedSqlSha256'', ''${PM_SQL_MEDIA_SHA256}'') }'`
    StrCpy $R5 `$R5, '    & $$ps @args', '    $$code = $$LASTEXITCODE', '  }'`
  !endif
  StrCpy $R5 `$R5, '} catch { $$code = 1 } finally { if ($$work -and (Test-Path -LiteralPath $$work) -and (([IO.File]::GetAttributes($$work) -band [IO.FileAttributes]::ReparsePoint) -eq 0)) { Remove-Item -LiteralPath $$work -Recurse -Force -ErrorAction SilentlyContinue } }', 'exit $$code') -join [char]10; $$b=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($$s)); try { $$p=Start-Process -FilePath (Join-Path $$sys 'WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + $$b) -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $$p.ExitCode } catch { $$ex=$$_.Exception; while($$ex){ if($$ex -is [System.ComponentModel.Win32Exception] -and $$ex.NativeErrorCode -eq 1223){ exit 11 }; $$ex=$$ex.InnerException }; if($$_.Exception.Message -match 'canceled by the user|operation was canceled'){ exit 11 }; exit 1 }`
  nsExec::ExecToLog `"$R1" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$R5"`
  StrCpy $R5 ""
  System::Call 'Kernel32::SetEnvironmentVariable(t "PM_NSIS_INSTDIR", i 0)'
  System::Call 'Kernel32::SetEnvironmentVariable(t "PM_NSIS_TARGET_DIR", i 0)'
!macroend

; An update keeps the old version whole in "<install dir>.previous" until the new files are in,
; so a power cut or a killed installer between the two steps loses nothing.
!macro customRemoveFiles
  SetOutPath $TEMP
  RMDir /r "$INSTDIR.previous"
  ${if} ${isUpdated}
    ClearErrors
    Rename "$INSTDIR" "$INSTDIR.previous"
    ${if} ${Errors}
      CreateDirectory "$PLUGINSDIR\old-install"
      Push ""
      Call un.atomicRMDir
      Pop $R0
      ${if} $R0 != 0
        DetailPrint "File is busy, aborting: $R0"
        Push ""
        Call un.restoreFiles
        Pop $R0
        Abort `Can't rename "$INSTDIR" to "$PLUGINSDIR\old-install".`
      ${endif}
    ${endif}
  ${endif}
  RMDir /r $INSTDIR
!macroend

; Force per-user mode unconditionally (including /S silent updates even if a stale HKLM key exists),
; then restore an interrupted "<install dir>.previous" update if present.
!macro customInit
  !ifndef BUILD_UNINSTALLER
    StrCpy $hasPerMachineInstallation "0"
    !insertmacro setInstallModePerUser
  !endif
  IfFileExists "$INSTDIR.previous\${APP_EXECUTABLE_FILENAME}" 0 pm_restore_done
    SetOutPath $TEMP
    RMDir /r "$INSTDIR.partial"
    ClearErrors
    IfFileExists "$INSTDIR\*.*" 0 pm_restore_move
      Rename "$INSTDIR" "$INSTDIR.partial"
      IfErrors pm_restore_done
    pm_restore_move:
    ClearErrors
    Rename "$INSTDIR.previous" "$INSTDIR"
    IfErrors pm_restore_done
    RMDir /r "$INSTDIR.partial"
  pm_restore_done:
!macroend

!macro customInstall
  RMDir /r "$INSTDIR.previous"
  StrCpy $R1 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  IfFileExists "$R1" pm_ps_found 0
    StrCpy $R1 "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
  pm_ps_found:
  SetShellVarContext all
  StrCpy $R2 $APPDATA
  SetShellVarContext current

  ; A beta copy sits beside the real app, so it never removes an installed version of it.
  !ifdef PM_BETA
    Goto pm_legacy_done
  !endif

  ${ifNot} ${isUpdated}
    ; 1. Versions before 1.0.0 were installed for all users (C:\Program Files).
    ;    Remove that copy so this one is the only one. Data is kept.
    ReadRegStr $R3 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    StrCmp $R3 "" pm_old_done
    pm_trim_old:
      StrCpy $R4 $R3 1 -1
      StrCmp $R4 "\" 0 pm_trimmed_old
      StrCpy $R3 $R3 -1
      Goto pm_trim_old
    pm_trimmed_old:
    IfFileExists "$R3\Uninstall Project Manager.exe" 0 pm_old_done
      DetailPrint "Removing the previous version (installed for all users)..."
      DetailPrint "Windows asks for administrator approval."
      !insertmacro PM_RunVerifiedElevated "remove" "$R3"
      Pop $R0
      StrCmp $R0 "0" pm_old_done
        MessageBox MB_OK|MB_ICONEXCLAMATION "The previous version of Project Manager could not be removed (code $R0).$\r$\n$\r$\nPlease uninstall the older 'Project Manager' in Settings > Apps.$\r$\nYour data is kept." /SD IDOK
    pm_old_done:

    ; 2. Versions before the rename were installed under the old name. Remove that copy so this
    ;    one is the only one. Its settings and data are kept. Never run user-writable code elevated.
    ${ifNot} ${UAC_IsAdmin}
      StrCpy $R3 "$LOCALAPPDATA\Programs\Project Manager"
      IfFileExists "$R3\Uninstall Project Manager.exe" 0 pm_legacy_done
        DetailPrint "Removing the previous version..."
        System::Call 'Kernel32::SetEnvironmentVariable(t "PM_NSIS_LEGACY_DIR", t "$R3")'
        nsExec::ExecToLog `"$R1" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$ErrorActionPreference='Stop'; $$s=[Environment]::GetFolderPath('System'); $$w=[Environment]::GetFolderPath('Windows'); $$env:PSModulePath=Join-Path $$s 'WindowsPowerShell\v1.0\Modules'; $$env:PATH=$$s+';'+$$w; $$d=[IO.Path]::GetFullPath($$env:PM_NSIS_LEGACY_DIR).TrimEnd('\'); $$u=Join-Path $$d 'Uninstall Project Manager.exe'; $$c=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\Project Manager'; if($$d -ine $$c){exit 1}; for($$p=$$u; $$p -and $$p -ne [IO.Path]::GetPathRoot($$p).TrimEnd('\'); $$p=Split-Path -Parent $$p){if([IO.File]::Exists($$p) -or [IO.Directory]::Exists($$p)){if(([IO.File]::GetAttributes($$p) -band [IO.FileAttributes]::ReparsePoint) -ne 0){exit 1}}}; if((Get-AuthenticodeSignature -LiteralPath $$u).Status -ne 'Valid'){exit 1}; exit 0"`
        Pop $R0
        System::Call 'Kernel32::SetEnvironmentVariable(t "PM_NSIS_LEGACY_DIR", i 0)'
        StrCmp $R0 "0" 0 pm_legacy_done
          SetOutPath $PLUGINSDIR
          CopyFiles /SILENT "$R3\Uninstall Project Manager.exe" "$PLUGINSDIR\legacy-uninstaller.exe"
          ExecWait '"$PLUGINSDIR\legacy-uninstaller.exe" /S /KEEP_APP_DATA _?=$R3' $R0
          Delete "$PLUGINSDIR\legacy-uninstaller.exe"
          StrCmp $R0 "0" 0 pm_legacy_done
            Delete "$R3\Uninstall Project Manager.exe"
            RMDir "$R3"
            Delete "$SMPROGRAMS\Project Manager.lnk"
            Delete "$DESKTOP\Project Manager.lnk"
    ${endIf}
  ${endIf}
  pm_legacy_done:

  ; Steps 3 and 4 take minutes on a first install: keep Windows from sleeping on its own until
  ; they end (ES_CONTINUOUS | ES_SYSTEM_REQUIRED, for this thread). A closed lid still sleeps it.
  System::Call 'kernel32::SetThreadExecutionState(i 0x80000001) i'

  ; 3. Database engine: once per PC. Require both the service registry entry and machine.json.
  ReadRegStr $R4 HKLM "SYSTEM\CurrentControlSet\Services\MSSQL$$PROJECTMGR" "ImagePath"
  StrCmp $R4 "" pm_provision
  !ifdef PM_BETA
    IfFileExists "$R2\${PM_DATA_FOLDER}\machine.json" pm_db_ready pm_provision
  !else
    IfFileExists "$R2\Modulus\machine.json" pm_db_ready 0
    IfFileExists "$R2\Project Manager\machine.json" 0 pm_provision
  !endif
  pm_db_ready:
    DetailPrint "The database engine is already set up on this PC."
    Goto pm_db_ok
  pm_provision:
  DetailPrint "Setting up the Modulus database engine..."
  DetailPrint "Windows asks for administrator approval. A first-time setup takes 5-15 minutes."
  !insertmacro PM_RunVerifiedElevated "provision" ""
  Pop $R0
  StrCmp $R0 "0" pm_db_ok
  StrCmp $R0 "11" 0 pm_db_check_unverified
    MessageBox MB_OK|MB_ICONEXCLAMATION "The database engine was not set up because administrator approval was not given.$\r$\n$\r$\nOpen Modulus and choose Repair, then approve the Windows prompt." /SD IDOK
    Goto pm_db_ok
  pm_db_check_unverified:
  StrCmp $R0 "21" 0 pm_db_failed
    MessageBox MB_OK|MB_ICONEXCLAMATION "The setup files did not match this installer's checksums, so nothing was run (code $R0).$\r$\n$\r$\nDownload the installer again and reinstall Modulus." /SD IDOK
    Goto pm_db_ok
  pm_db_failed:
    MessageBox MB_OK|MB_ICONEXCLAMATION "The database engine could not be set up (code $R0).$\r$\n$\r$\nModulus will offer to repair it when you open it.$\r$\nDetails: $R2\${PM_DATA_FOLDER}\logs\provision.log" /SD IDOK
  pm_db_ok:

  ; 4. Database schema: migrations, stored procedures and the pre-upgrade backup
  ;    run HERE, on every install and update, as a deploy step (ADR-0082). The app
  ;    itself only reads the schema version when it starts, so a schema that could
  ;    not be applied never stops it opening an up-to-date database. Not elevated:
  ;    the app's SQL login already owns its own database.
  DetailPrint "Updating the Modulus database..."
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --apply-database' $R0
  StrCmp $R0 "0" pm_schema_ok
  ; 2 = this PC has no database engine yet; the step above has already said so.
  StrCmp $R0 "2" pm_schema_ok 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Modulus could not update its database (code $R0).$\r$\n$\r$\nPart of the update may already have been made. Open Modulus and it will offer to finish it.$\r$\nDetails: $APPDATA\${PM_DATA_FOLDER}\logs\main.log" /SD IDOK
  pm_schema_ok:
  System::Call 'kernel32::SetThreadExecutionState(i 0x80000000) i'
!macroend

; Uninstall keeps the database and its backups on purpose (client data).
; To remove them completely: uninstall "Microsoft SQL Server 2022" from
; Apps & features and delete %ProgramData%\Modulus.
