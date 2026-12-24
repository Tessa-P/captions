@echo off
setlocal
cd /d "%~dp0"
title Grandma's captions - setup
if not exist wrangler.jsonc (
  echo Please unzip the folder first: right-click the zip, choose Extract All, then run setup.bat inside it.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is needed first. In the page that opens, download the LTS version for Windows,
  echo install it with the default choices, then double-click setup.bat again.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)
echo.
echo Step 1 of 4: getting the Cloudflare tool. This can take a minute.
call npm install --no-fund --no-audit
if errorlevel 1 goto failed
echo.
echo Step 2 of 4: signing in to Cloudflare. A browser page will open. Choose Allow.
call npx wrangler login
if errorlevel 1 goto failed
echo.
echo Step 3 of 4: putting the site online.
echo If it asks to register a workers.dev subdomain, say yes and pick any name.
call npx wrangler deploy
if errorlevel 1 goto failed
echo.
echo Step 4 of 4: your two private settings. What you type is hidden, so nothing will seem to appear.
echo.
echo First, paste your Deepgram key and press Enter.
call npx wrangler secret put DEEPGRAM_API_KEY
if errorlevel 1 goto failed
echo.
echo Now make up a family code and press Enter. Use two or three random words, and remember it.
call npx wrangler secret put FAMILY_CODE
if errorlevel 1 goto failed
echo.
echo All done. Your address is the one ending in workers.dev, shown under step 3 above.
echo Open it on the laptop, type the family code, then press "Add a phone".
pause
exit /b 0
:failed
echo.
echo Something went wrong. Copy the last few lines above and send them to Claude. Leave out the Deepgram key.
pause
exit /b 1
