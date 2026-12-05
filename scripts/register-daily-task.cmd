@echo off
REM Registruje dnevnu sinhronizaciju (GigaHub + giga.ba) u Windows Task Scheduler.
REM Pokreni jednom, dvoklikom ili iz cmd-a:  scripts\register-daily-task.cmd
REM Vrijeme se mijenja u liniji /ST ispod (24h format).

set TASK=GIGA AI dnevna sinhronizacija
set START=05:00
set ROOT=%~dp0..

schtasks /Create /F /SC DAILY /ST %START% /TN "%TASK%" ^
 /TR "cmd /c cd /d \"%ROOT%\" && node scripts\daily-sync.cjs >> backups\daily-task.log 2>&1"

if %ERRORLEVEL%==0 (
  echo.
  echo Uspjesno: zadatak "%TASK%" je zakazan svaki dan u %START%.
  echo Logovi: backups\daily-sync.log i backups\daily-task.log
) else (
  echo.
  echo Greska: zadatak nije zakazan. Pokreni ovaj fajl kao administrator.
)
pause
