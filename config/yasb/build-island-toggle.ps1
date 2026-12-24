# Compiles island_toggle.cs into island_toggle.exe next to it.
# A Windows (not console) application, so a click never flashes a console window.
$src = Join-Path $PSScriptRoot 'island_toggle.cs'
$exe = Join-Path $PSScriptRoot 'island_toggle.exe'

if (Test-Path $exe) { Remove-Item $exe -Force }
# -Encoding UTF8: Windows PowerShell otherwise reads a BOM-less source as ANSI and
# compiles any non-ASCII literal into mojibake.
Add-Type -TypeDefinition (Get-Content $src -Raw -Encoding UTF8) -OutputAssembly $exe -OutputType WindowsApplication
if (Test-Path $exe) { "built $exe ({0} KB)" -f [math]::Round((Get-Item $exe).Length / 1KB, 1) }
else { throw "island_toggle.exe was not produced" }

# Console build of the same source for the bar's background polls (--label, --print).
# YASB starts polls with CREATE_NO_WINDOW, so no console flashes; a windowed build
# made Windows show the busy (app-starting) pointer on every 2 s poll.
$label = Join-Path $PSScriptRoot 'island_label.exe'
if (Test-Path $label) { Remove-Item $label -Force }
Add-Type -TypeDefinition (Get-Content $src -Raw -Encoding UTF8) -OutputAssembly $label -OutputType ConsoleApplication
if (Test-Path $label) { "built $label ({0} KB)" -f [math]::Round((Get-Item $label).Length / 1KB, 1) }
else { throw "island_label.exe was not produced" }
