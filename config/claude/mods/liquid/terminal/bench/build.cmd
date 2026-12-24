@rem Builds bench.exe next to this file with MSVC (Visual Studio 18 Community).
@cd /d %~dp0
@call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat" >NUL
cl /nologo /O2 /EHsc /std:c++20 bench.cpp
