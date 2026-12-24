<#
    liquid.ps1 - helpers for install.ps1's `liquid` component (the LIQUID terminal).
    Dot-source it after common.ps1. Settings files are edited by lib/liquid.mjs.
#>

function Set-CmdAutoRun {
    <#  Adds `call "<Script>"` to cmd.exe's AutoRun and keeps what is already there.
        cmd runs AutoRun for every cmd.exe; the intro's autorun.cmd exits at once for
        cmd /c and cmd /k, so scripts and tools do not see it. #>
    param(
        [Parameter(Mandatory)][string]$Script,
        [string]$Key = 'HKCU:\Software\Microsoft\Command Processor'
    )

    if (-not (Test-Path $Key)) { New-Item -Path $Key -Force | Out-Null }
    $item    = Get-ItemProperty -Path $Key -ErrorAction SilentlyContinue
    $current = if ($item -and $item.PSObject.Properties['AutoRun']) { [string]$item.AutoRun } else { '' }

    if ($current -like '*liquid-intro\autorun.cmd*') {
        Write-Ok 'cmd AutoRun already calls the intro'
        return
    }
    $call  = "call `"$Script`""
    $value = if ([string]::IsNullOrWhiteSpace($current)) { $call } else { "$current & $call" }
    Set-ItemProperty -Path $Key -Name AutoRun -Value $value
    Write-Ok 'cmd AutoRun calls the intro'
}

function Build-LiquidPulse {
    <#  Compiles liquid-pulse.exe from pulse.cpp with MSVC (found with vswhere), unless
        the exe is already newer than its source. Returns $true when the exe exists.
        The flags are the ones in pulse\build.cmd. #>
    param([Parameter(Mandatory)][string]$PulseDir)

    $src = Join-Path $PulseDir 'pulse.cpp'
    $exe = Join-Path $PulseDir 'liquid-pulse.exe'
    if ((Test-Path $exe) -and (Get-Item $exe).LastWriteTime -ge (Get-Item $src).LastWriteTime) {
        Write-Ok 'liquid-pulse.exe (up to date)'
        return $true
    }

    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs = if (Test-Path $vswhere) {
        & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    }
    if (-not $vs) {
        Write-Warn 'liquid-pulse.exe not built: no MSVC C++ tools found.'
        Write-Info 'Install Visual Studio Build Tools with "Desktop development with C++", then re-run -Components liquid.'
        Write-Info 'Without it the water still moves for Claude Code, but not for cmd commands or other agents.'
        return $false
    }

    # A .cmd file, not cmd /c "...": Windows PowerShell mangles nested quotes on native calls.
    # /d keeps cmd's AutoRun (the intro) out of the build.
    $bat = Join-Path $env:TEMP "build-liquid-pulse-$PID.cmd"
    Set-Content -Path $bat -Encoding ASCII -Value @(
        '@echo off'
        "call `"$(Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat')`" >NUL"
        "cd /d `"$PulseDir`""
        'cl /nologo /O2 /EHsc /std:c++20 /W3 pulse.cpp /Fe:liquid-pulse.exe /link /SUBSYSTEM:WINDOWS /ENTRY:wmainCRTStartup'
    )
    $ErrorActionPreference = 'Continue'   # see Invoke-LiquidNode
    $log = & cmd.exe /d /c $bat 2>&1
    $code = $LASTEXITCODE
    Remove-Item $bat -Force -ErrorAction SilentlyContinue

    if ($code -ne 0 -or -not (Test-Path $exe)) {
        Write-Err "liquid-pulse.exe failed to compile (exit $code)"
        $log | Select-Object -Last 5 | ForEach-Object { Write-Info "$_" }
        return $false
    }
    Write-Ok 'liquid-pulse.exe (compiled from source)'
    return $true
}

function Invoke-LiquidNode {
    <#  Runs lib/liquid.mjs (or another Node script) and prints its lines as info. #>
    param([Parameter(Mandatory)][string[]]$Arguments)
    # Windows PowerShell 5.1 turns a native stderr line into a terminating error under
    # 'Stop' (Node prints its warnings there), so this call runs under 'Continue'.
    $ErrorActionPreference = 'Continue'
    $out = & node @Arguments 2>&1
    $out | ForEach-Object { Write-Info "$_" }
    if ($LASTEXITCODE -ne 0) { Write-Err "node $($Arguments[0] | Split-Path -Leaf) failed (exit $LASTEXITCODE)" }
}
