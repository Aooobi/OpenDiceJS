param(
  [string]$Source = '',
  [string]$Target = '',
  [string]$Node = '',
  [string]$Zip = ''
)
$ErrorActionPreference = 'Stop'
if (-not $Source) {
  $cand = Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'OpenDiceJS-public'
  if (Test-Path $cand) { $Source = $cand } else { $Source = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path }
}
if (-not $Target) { $Target = Join-Path (Split-Path $Source -Parent) 'OpenDiceJS-lazy' }
if (-not $Node) { $Node = (Get-Command node).Source }
$ver = 'dev'
try { $h = Get-Content (Join-Path $Source 'index.html') -Raw; if ($h -match '\?v=([0-9a-z]+)') { $ver = $Matches[1] } } catch {}
if (-not $Zip) { $Zip = Join-Path (Split-Path $Source -Parent) ("OpenDiceJS-lazy-$ver.zip") }
if (-not (Test-Path $Source)) { throw "source not found: $Source" }
if (-not (Test-Path $Node)) { throw "node not found: $Node" }

$exe = Join-Path $PSScriptRoot 'out\OpenDiceJS.exe'
if (-not (Test-Path $exe)) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (-not (Test-Path $csc)) { throw 'csc.exe not found; install .NET Framework 4.x or put OpenDiceJS.exe in packaging/out' }
  New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot 'out') | Out-Null
  & $csc /nologo /target:winexe "/out:$exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll (Join-Path $PSScriptRoot 'OpenDiceJS-Launcher.cs')
  if ($LASTEXITCODE -ne 0) { throw 'launcher compile failed' }
}

if (Test-Path $Target) { Remove-Item -LiteralPath $Target -Recurse -Force }
New-Item -ItemType Directory -Path $Target, (Join-Path $Target 'app'), (Join-Path $Target 'runtime') | Out-Null

# app = 公开树（不含 .github 等仓库元数据；玩家只需要游戏+文档）
Get-ChildItem -LiteralPath $Source -Force |
  Where-Object { @('.git', '.github', '.gitignore', '.gitattributes', 'data', 'logs', '.run', 'packaging') -notcontains $_.Name } |
  ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $Target 'app') -Recurse -Force }

Get-ChildItem -LiteralPath $Source -File -Filter '*.md' | Copy-Item -Destination $Target -Force
Copy-Item -LiteralPath (Join-Path $Source 'LICENSE') -Destination (Join-Path $Target 'LICENSE') -Force
Copy-Item -LiteralPath (Join-Path $Source 'NOTICE') -Destination (Join-Path $Target 'NOTICE') -Force
Copy-Item -LiteralPath (Join-Path $Source '使用说明.txt') -Destination (Join-Path $Target '使用说明.txt') -Force
Copy-Item -LiteralPath (Join-Path $Source 'docs') -Destination (Join-Path $Target 'docs') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $Source 'assets') -Destination (Join-Path $Target 'assets') -Recurse -Force
New-Item -ItemType Directory -Force -Path (Join-Path $Target 'packaging') | Out-Null
Copy-Item -LiteralPath (Join-Path $Source 'packaging\README.md') -Destination (Join-Path $Target 'packaging\README.md') -Force
Copy-Item -LiteralPath $Node -Destination (Join-Path $Target 'runtime\node.exe') -Force
Copy-Item -LiteralPath $exe -Destination (Join-Path $Target 'OpenDiceJS.exe') -Force

$size = (Get-ChildItem $Target -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ("built: {0} ({1:N1} MB)" -f $Target, ($size / 1MB))
if (Test-Path $Zip) { Remove-Item -LiteralPath $Zip -Force }
Compress-Archive -Path (Join-Path $Target '*') -DestinationPath $Zip -CompressionLevel Optimal
$z = Get-Item $Zip
Write-Host ("zip: {0} ({1:N1} MB)" -f $z.FullName, ($z.Length / 1MB))
