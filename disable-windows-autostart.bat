@echo off
if exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\KiksOutreach.vbs" (
  del /F /Q "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\KiksOutreach.vbs"
  echo Kiks Outreach Windows auto-start DISABLED.
) else (
  echo Kiks Outreach auto-start was not installed.
)
