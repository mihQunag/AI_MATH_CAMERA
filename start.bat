@echo off
chcp 65001 >nul
echo Dang khoi dong may chu AI Camera Toan Hoc...
start "" http://localhost:8080
python -m http.server 8080
pause
