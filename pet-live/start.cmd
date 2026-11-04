@echo off
rem 一键启动大肥鱼直播链路：start.cmd <你的直播间短号>
rem 房间号获取：直播伴侣开播后，浏览器打开 https://live.douyin.com 进自己直播间，地址栏最后一段数字
set ROOM=%1
if "%ROOM%"=="" set ROOM=14214746370
cd /d %~dp0
start "pet-live-server" cmd /c "node server.mjs %ROOM% ^> server.log 2^> server.err"
timeout /t 6 >nul
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --autoplay-policy=no-user-gesture-required --app=http://127.0.0.1:7722/scene
echo 已启动：弹幕监听+AI回复+TTS+场景页（房间 %ROOM%）
