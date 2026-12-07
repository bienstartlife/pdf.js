@echo off
cd /d C:\Users\J2SL\Documents\BienPDF-Reader
git add .
set /p mensaje=Escribe el mensaje del commit: s
git commit -m "%mensaje%"
git push
pause