@echo off
echo Stopping Ideal Studio POS Background Service...
powershell -Command "$p = Get-NetTCPConnection -LocalPort 5000 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess; if ($p) { Stop-Process -Id $p -Force; Write-Host 'Ideal Studio POS stopped successfully.' } else { Write-Host 'POS is not currently running.' }"
ping 127.0.0.1 -n 2 >nul
