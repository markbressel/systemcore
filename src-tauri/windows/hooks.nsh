; SystemCore installer hooks (Tauri NSIS).

; RAM/motherboard RGB and the CPU temperature need PawnIO, a signed hardware-access driver (https://pawnio.eu).
; Its official installer ships with SystemCore (redistribution is allowed) and runs silently once; it asks
; for administrator rights itself. Skipped when PawnIO is already installed. Declining it only disables
; those features. PawnIO stays installed on uninstall: other hardware tools may use it too.
!macro NSIS_HOOK_POSTINSTALL
  ; Same check as the app (pawnio::installed): the driver service is registered.
  SetRegView 64
  ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\PawnIO" "ImagePath"
  SetRegView lastused
  ${If} $0 == ""
    DetailPrint "Installing the PawnIO hardware driver..."
    ; Not ExecWait: the setup requires administrator and CreateProcess cannot elevate (error 740) from
    ; this per-user installer, so it silently never ran. ShellExecute "runas" shows the UAC prompt.
    ExecShellWait "runas" "$INSTDIR\pawnio\PawnIO_setup.exe" "-install -silent" SW_HIDE
    DetailPrint "PawnIO setup finished"
  ${EndIf}
!macroend

; "Start with Windows" is a Task Scheduler task (SystemCore runs as administrator); remove it with the app.
!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::Exec 'schtasks /Delete /TN "SystemCore" /F'
!macroend
