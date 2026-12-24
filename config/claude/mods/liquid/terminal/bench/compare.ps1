# Compares shaders with bench.exe, round-robin: each runs once per round, and the table shows each one's fastest run.
# Other programs that draw on the same GPU (open WT windows) slow single runs, so compare ratios, not raw times.
#   .\compare.ps1 -Shaders ..\liquid.hlsl, C:\old\liquid.hlsl -Mode idle -Adapter Intel
param([string[]]$Shaders, [string]$Mode = 'idle', [string]$Adapter = 'Intel', [int]$Rounds = 4, [int]$Frames = 150)
$bench = Join-Path $PSScriptRoot 'bench.exe'
$best = @{}
for ($r = 0; $r -lt $Rounds; $r++) {
  foreach ($s in $Shaders) {
    $out = & $bench $s $Mode $Adapter $Frames 2>$null | Select-Object -Last 1
    if ($out -match '^([\d.]+) ms') {
      $ms = [double]$Matches[1]
      if (-not $best.ContainsKey($s) -or $ms -lt $best[$s]) { $best[$s] = $ms }
    } else { "$s : $out" }
  }
}
$base = $best[$Shaders[0]]
foreach ($s in $Shaders) { '{0,7:N3} ms  {1,5:N2}x  {2}' -f $best[$s], ($best[$s] / $base), $s }
