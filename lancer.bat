@echo off
REM Lance l'application en mode developpement (installe les dependances la premiere fois)
if not exist node_modules call npm install
call npm start
