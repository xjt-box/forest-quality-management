@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "frontend\dist\index.html" goto missing
set "HOST=127.0.0.1"
if not defined PORT set "PORT=8196"
if not defined FOREST_QUALITY_PYTHON_BIN (
    where python >nul 2>&1 && set "FOREST_QUALITY_PYTHON_BIN=python"
)
echo Open http://127.0.0.1:%PORT%/forest-quality/
node backend\src\server.mjs
set "DEMO_EXIT=%ERRORLEVEL%"
popd
if not "%DEMO_EXIT%"=="0" pause
exit /b %DEMO_EXIT%
:missing
echo Build the frontend first: npm.cmd --prefix frontend ci ^&^& npm.cmd --prefix frontend run build
popd
pause
exit /b 1
