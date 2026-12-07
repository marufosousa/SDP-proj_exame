@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo Foi criado o ficheiro .env.
  echo Abre e configura os segredos antes de iniciar a aplicacao.
  notepad ".env"
  echo Guarda o .env e volta a abrir INICIAR_WINDOWS.bat.
  pause
  exit /b 0
)
if not exist "C:\Program Files\Git\bin\bash.exe" (
  echo Git for Windows nao encontrado em C:\Program Files\Git\bin\bash.exe
  echo Consulta o README.md para executar manualmente.
  pause
  exit /b 1
)
"C:\Program Files\Git\bin\bash.exe" "./scripts/start-lab.sh"
if errorlevel 1 (
  echo Falha ao iniciar. Consulta a mensagem acima.
  pause
  exit /b 1
)
echo.
echo Banco Meridian: https://localhost:8443
pause
