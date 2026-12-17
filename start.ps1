param([ValidateRange(1024,65535)][int]$Port = 9224, [switch]$DiagnosticLog)
$ErrorActionPreference = 'Stop'
$app = Get-AppxPackage -Name OpenAI.Codex
if (-not $app) { throw '找不到 Codex Desktop 的 Microsoft Store 版本。' }
$node = Get-Command node.exe -ErrorAction Stop
$version = (& $node.Source --version).TrimStart('v').Split('.')[0]
if ([int]$version -lt 22) { throw '需要 Node.js 22 或更新版本。' }
$main = @(Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($app.InstallLocation,[StringComparison]::OrdinalIgnoreCase) -and $_.CommandLine -notmatch '--type=' })
try { $endpoint = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 -NoProxy } catch { $endpoint = $null }
if ($endpoint) {
    $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction Stop
    if ($main.Count -eq 0 -or $listener.OwningProcess -notin $main.ProcessId) { throw '调试端口已被其他进程占用，未启动状态栏。' }
} elseif ($main.Count -gt 0) {
    throw 'Codex 已运行但未启用调试端口，请彻底退出 Codex 后重新运行此启动器。'
} else {
    & (Join-Path $PSScriptRoot 'activate-codex.ps1') -Port $Port
    $deadline = (Get-Date).AddSeconds(60)
    do {
        Start-Sleep -Seconds 2
        try { $endpoint = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 -NoProxy } catch { $endpoint = $null }
    } while (-not $endpoint -and (Get-Date) -lt $deadline)
    if (-not $endpoint) { throw 'Codex 调试端口启动超时。' }
    $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction Stop
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if (-not $owner.ExecutablePath -or -not $owner.ExecutablePath.StartsWith($app.InstallLocation,[StringComparison]::OrdinalIgnoreCase)) { throw '调试端口的进程不是 Codex，状态栏未启动。' }
}
$script = Join-Path $PSScriptRoot 'codex-statusbar.mjs'
$exists = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($script) -and $_.CommandLine -match "--port\s+$Port(\s|$)" }
if (-not $exists) {
    $nodeArgs = @('"'+$script+'"','--port',"$Port",'--interval','3000')
    if ($DiagnosticLog) { $nodeArgs += '--diagnostic-log' }
    Start-Process -FilePath $node.Source -ArgumentList $nodeArgs -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
}
