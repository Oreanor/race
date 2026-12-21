# Aggregate only. Never log the instance names of other applications.
$names = @(
  '\Processor Information(_Total)\% Processor Performance',
  '\Processor Information(_Total)\% Processor Time',
  '\Memory\Available MBytes',
  '\Memory\Pages Input/sec',
  '\GPU Engine(*engtype_3D)\Utilization Percentage'
)
Get-Counter -Counter $names -Continuous -ErrorAction SilentlyContinue | ForEach-Object {
  $row = @{ at = ([DateTimeOffset]$_.Timestamp).ToUnixTimeMilliseconds(); gpu3d = 0.0 }
  foreach ($value in $_.CounterSamples) {
    if ($value.Status -gt 1) { continue }
    $n = [Math]::Round($value.CookedValue, 2)
    switch -Wildcard ($value.Path) {
      '*processor performance' { $row.clockPct = $n }
      '*processor time' { $row.cpu = $n }
      '*available mbytes' { $row.free = $n }
      '*pages input/sec' { $row.pages = $n }
      '*engtype_3d)*' { $row.gpu3d += $n }
    }
  }
  [Console]::WriteLine(($row | ConvertTo-Json -Compress))
}
