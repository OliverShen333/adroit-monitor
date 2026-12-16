@echo off
rem Answers ssh keyboard-interactive prompts for the Adroit Monitor tunnel. Only Duo prompts are answered; anything else
rem (password, key passphrase) exits non-zero so a wrong answer is never sent.
setlocal EnableDelayedExpansion
set "P=%~1"
echo(!P!| findstr /i /c:"duo" /c:"passcode" /c:"two-factor" /c:"option" >nul
if errorlevel 1 exit /b 1
if "%ADROIT_DUO_ANSWER%"=="" (echo push) else (echo %ADROIT_DUO_ANSWER%)
exit /b 0
