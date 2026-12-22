@echo off
rem Build frontend, refresh frontend/dist.zip, commit and push.
rem Usage: deploy.bat [optional commit message]
setlocal
cd /d "%~dp0"

echo ==^> Building frontend...
cd frontend
call npm run build
if errorlevel 1 exit /b 1
python -c "import shutil; shutil.make_archive('dist','zip','dist')"
if errorlevel 1 exit /b 1
cd ..

set MSG=%*
if "%MSG%"=="" set MSG=Update

echo ==^> Committing and pushing...
git add -A
git diff --cached --quiet
if errorlevel 1 git commit -m "%MSG%"
git push origin main

echo ==^> Pushed. On the server run: cd ^<this repo's clone^> ^&^& bash deploy.sh
endlocal
