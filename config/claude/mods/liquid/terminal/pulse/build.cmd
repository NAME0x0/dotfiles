@rem Builds liquid-pulse.exe next to this file with MSVC (Visual Studio 18 Community). A Windows-subsystem program with
@rem a console entry point: it opens no window and has no console of its own.
@cd /d %~dp0
@call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat" >NUL
cl /nologo /O2 /EHsc /std:c++20 /W3 pulse.cpp /Fe:liquid-pulse.exe /link /SUBSYSTEM:WINDOWS /ENTRY:wmainCRTStartup
