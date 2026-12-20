@echo off
echo ===================================================
echo   RE-Suite (Reliability Engineering Analytics)
echo   로컬 웹 서버를 실행합니다...
echo ===================================================
echo.
echo [INFO] 기본 웹 브라우저를 통해 http://localhost:8000 을 오픈합니다.
echo [INFO] 서버를 종료하려면 이 터미널에서 Ctrl+C를 누르세요.
echo.

start "" "http://localhost:8000"
py -m http.server 8000
