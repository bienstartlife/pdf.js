@echo off
chcp 65001 >nul
set "REPO_DIR=C:\Users\manue\pdf.js"

if not exist "%REPO_DIR%" (
    echo [ERROR] No se encontro la carpeta: %REPO_DIR%
    pause
    exit /b 1
)

cd /d "%REPO_DIR%"
echo ========================================
echo Repositorio: %CD%
for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD 2^>nul') do set "RAMA=%%b"
echo Rama actual: %RAMA%
echo ========================================

git status -s
echo.
set /p "MSG=Escribe el mensaje del commit (Enter para usar mensaje por defecto): "
if "%MSG%"=="" set "MSG=feat(gesture-control): actualizar gestos de mano completa"

git add .
if errorlevel 1 (
    echo [ERROR] Fallo al agregar archivos con git add.
    pause
    exit /b 1
)

git commit -m "%MSG%"
if errorlevel 1 (
    echo [AVISO] No habia cambios nuevos para confirmar o el commit no se completo.
)

echo.
echo Subiendo cambios a origin/%RAMA%...
git push -u origin "%RAMA%"
if errorlevel 1 (
    echo [ERROR] Fallo el git push. Revisa tu conexion o credenciales de GitHub.
    pause
    exit /b 1
)

echo.
echo [OK] Actualizacion completada en %RAMA%.
pause
