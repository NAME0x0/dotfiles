# Adds (or with -Remove, deletes) the right-click entries that call german_toggle.ahk.
# Per-user (HKCU), so no admin rights needed. On Windows 11 the entries sit under
# "Show more options" (or Shift+Right-click).
param([switch]$Remove)

$ahk    = 'C:\Program Files\AutoHotkey\v2\AutoHotkey64.exe'
$helper = Join-Path $PSScriptRoot 'german_toggle.ahk'

$entries = @(
    @{ Key = 'GermanLettersOff'; Label = 'German letters: turn OFF for this app'; Mode = 'off' },
    @{ Key = 'GermanLettersOn';  Label = 'German letters: turn ON for this app';  Mode = 'on'  }
)

foreach ($ext in '.exe', '.lnk') {
    foreach ($e in $entries) {
        $key = "HKCU:\Software\Classes\SystemFileAssociations\$ext\shell\$($e.Key)"
        if ($Remove) {
            Remove-Item $key -Recurse -ErrorAction SilentlyContinue
            continue
        }
        New-Item "$key\command" -Force | Out-Null
        Set-ItemProperty $key -Name '(default)' -Value $e.Label
        Set-ItemProperty "$key\command" -Name '(default)' -Value "`"$ahk`" `"$helper`" $($e.Mode) `"%1`""
    }
}
