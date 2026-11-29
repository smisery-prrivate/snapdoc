@echo off
rem Puts a Snapdoc shortcut into the Startup folder of the current user (double-click once):
rem Snapdoc then opens as its own window at every Windows logon and keeps the PDF copies in the
rem chosen folder (for example the Proton Drive folder) up to date.
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut(\"$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\Snapdoc.lnk\"); $s.TargetPath='C:\Program Files\Google\Chrome\Application\chrome.exe'; $s.Arguments='--app=https://smisery-prrivate.github.io/snapdoc/'; $s.Description='Snapdoc'; $s.Save(); Write-Host ('Created: ' + $s.FullName)"
echo.
echo Done. Snapdoc starts with Windows from now on. To undo: delete Snapdoc.lnk from shell:startup.
pause
