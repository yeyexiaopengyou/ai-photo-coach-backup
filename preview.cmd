@echo off
setlocal
cd /d "%~dp0"
set "PORT=5173"
node -e "fetch('http://127.0.0.1:5173/api/health',{signal:AbortSignal.timeout(2000)}).then(r=>r.json()).then(d=>process.exit(d.service==='ai-photo-coach-node'?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" "http://localhost:5173/"
  exit /b 0
)
node backend-node/server.js --open
if errorlevel 1 pause