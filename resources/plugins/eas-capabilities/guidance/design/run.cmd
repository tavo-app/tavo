@echo off
chcp 65001 >nul
rem 跑随包的设计脚本：run.cmd derive^|audit^|picker^|components ^<参数...^>
rem 先找系统里的 node，没有就用本应用自带的运行时以 node 模式跑。
setlocal
set "HERE=%~dp0"
set "TOOL=%~1"
if "%TOOL%"=="derive" goto ok
if "%TOOL%"=="audit" goto ok
if "%TOOL%"=="picker" goto ok
if "%TOOL%"=="components" goto ok
echo 用法：run.cmd derive^|audit^|picker^|components ^<参数...^> 1>&2
exit /b 2
:ok
set "SCRIPT=%HERE%scripts\%TOOL%.mjs"
set "ARGS="
:loop
shift
if "%~1"=="" goto run
set ARGS=%ARGS% "%~1"
goto loop
:run
where node >nul 2>nul
if not errorlevel 1 goto usenode
rem 随包位置：安装目录\resources\plugins\eas-capabilities\guidance\design，向上五层是安装目录
rem 程序名 2026-11-30 起叫 TAVO.exe（改名前叫 Eas-Term.exe，两个都认）
set "APP=%HERE%..\..\..\..\..\TAVO.exe"
if not exist "%APP%" set "APP=%HERE%..\..\..\..\..\Eas-Term.exe"
if not exist "%APP%" goto missing
set "ELECTRON_RUN_AS_NODE=1"
"%APP%" "%SCRIPT%"%ARGS%
exit /b %errorlevel%
:usenode
node "%SCRIPT%"%ARGS%
exit /b %errorlevel%
:missing
echo 找不到可用的 node，也找不到本应用自带的运行时。装一个 Node 18 及以上再试。 1>&2
exit /b 3
