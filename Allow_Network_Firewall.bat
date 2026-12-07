@echo off
:: Batch file to allow Port 5000 for LAN/Wi-Fi devices in Windows Firewall
echo Adding Firewall Rule for Ideal Studio POS (Port 5000)...
netsh advfirewall firewall add rule name="Ideal Studio POS Port 5000" dir=in action=allow protocol=TCP localport=5000
echo.
echo Done! Other computers and phones on your Wi-Fi can now connect without any block.
pause
