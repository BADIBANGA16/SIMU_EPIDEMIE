@echo off
REM Installe les dependances puis construit l'installateur et la version portable Windows dans dist\
call npm install
if errorlevel 1 goto erreur
call npm test
if errorlevel 1 goto erreur_tests
call npm run dist
if errorlevel 1 goto erreur
echo.
echo Termine : voir le dossier dist\
pause
exit /b 0
:erreur_tests
echo Les tests ont echoue : construction annulee.
pause
exit /b 1
:erreur
echo La construction a echoue. Verifiez que Node.js 20 ou plus recent est installe.
pause
exit /b 1
