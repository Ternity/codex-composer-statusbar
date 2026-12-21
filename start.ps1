param(
    [ValidateRange(1024,65535)][int]$Port = 9224,
    [switch]$DiagnosticLog,
    [string]$ProxyScheme = '',
    [string]$ProxyHost = '',
    [ValidateRange(0,65535)][int]$ProxyPort = 0,
    [switch]$NoProxy
)
$ErrorActionPreference = 'Stop'

function Get-LauncherProxy {
    $configPath = Join-Path $PSScriptRoot 'proxy.json'
    $config = $null
    if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        try {
            $config = Get-Content -LiteralPath $configPath -Raw -Encoding utf8 | ConvertFrom-Json
        } catch {
            throw "无法读取代理配置 ${configPath}：$($_.Exception.Message)"
        }
    }

    $enabled = $false
    if ($null -ne $config) {
        $enabled = if ($config.PSObject.Properties['enabled']) { [bool]$config.enabled } else { $true }
    }
    $scheme = if ($null -ne $config -and $config.PSObject.Properties['scheme'] -and $config.scheme) { [string]$config.scheme } else { 'http' }
    $hostName = if ($null -ne $config -and $config.PSObject.Properties['host'] -and $config.host) { [string]$config.host } else { '' }
    $portNumber = if ($null -ne $config -and $config.PSObject.Properties['port'] -and $null -ne $config.port) { [int]$config.port } else { 0 }

    if ($ProxyScheme) { $scheme = $ProxyScheme; $enabled = $true }
    if ($ProxyHost) { $hostName = $ProxyHost; $enabled = $true }
    if ($ProxyPort -gt 0) { $portNumber = $ProxyPort; $enabled = $true }
    if ($NoProxy) { $enabled = $false }
    if (-not $enabled) {
        return [pscustomobject]@{ Enabled = $false; Scheme = ''; Host = ''; Port = 0; Url = '' }
    }

    if ([string]::IsNullOrWhiteSpace($hostName)) {
        throw "代理已启用，但 $configPath 缺少 host，且未传入 -ProxyHost。"
    }
    if ($portNumber -lt 1 -or $portNumber -gt 65535) {
        throw "代理端口无效（$portNumber）。请在 $configPath 设置 1-65535 的 port，或传入 -ProxyPort。"
    }
    $scheme = $scheme.Trim().ToLowerInvariant()
    if ($scheme -notin @('http', 'https', 'socks5', 'socks5h')) {
        throw "不支持的代理协议 '$scheme'。proxy.json 的 scheme 可用 http、https、socks5 或 socks5h。"
    }
    $hostName = $hostName.Trim()
    $hostType = [Uri]::CheckHostName($hostName)
    if ($hostType -eq [UriHostNameType]::Unknown -or $hostName -notmatch '^(?:[a-z0-9._-]+|\[?[a-f0-9:.]+\]?)$') {
        throw '代理地址格式无效：host 只填主机名或 IP，不要带协议、端口、路径或凭据。'
    }
    $authority = if ($hostName.Contains(':') -and -not $hostName.StartsWith('[')) { "[$hostName]:$portNumber" } else { "${hostName}:$portNumber" }
    return [pscustomobject]@{
        Enabled = $true
        Scheme = $scheme
        Host = $hostName
        Port = $portNumber
        Url = "${scheme}://$authority"
    }
}

function Test-CodexProxyMatches([string]$CommandLine, [string]$ExpectedUrl) {
    if ([string]::IsNullOrWhiteSpace($CommandLine)) { return $false }
    $flags = [regex]::Matches($CommandLine, '(?i)(?:^|\s)"?--proxy-server(?:=(?:"([^"]+)"|([^\s"]+)))?"?(?=\s|$|=)')
    if (-not $ExpectedUrl) { return $flags.Count -eq 0 }
    if ($flags.Count -ne 1) { return $false }
    $actual = $flags[0].Groups[1].Value + $flags[0].Groups[2].Value
    return [string]::Equals($actual, $ExpectedUrl, [StringComparison]::OrdinalIgnoreCase)
}

function Write-LauncherState([string]$State) {
    try {
        $log = Join-Path $PSScriptRoot "launcher-$Port.log"
        $line = '{0:o} {1} {2}' -f [DateTimeOffset]::Now, $PID, $State
        if ((Get-Item -LiteralPath $log -ErrorAction SilentlyContinue).Length -ge 64KB) {
            Set-Content -LiteralPath $log -Value $line -Encoding utf8
        } else {
            Add-Content -LiteralPath $log -Value $line -Encoding utf8
        }
    } catch {}
}

function Show-RecoveryPrompt {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = [System.Windows.Forms.Form]::new()
    try {
        $dialog.Text = '恢复 Codex 状态栏'
        $dialog.ClientSize = [System.Drawing.Size]::new(520, 150)
        $dialog.StartPosition = 'CenterScreen'
        $dialog.WindowState = 'Normal'
        $dialog.ShowInTaskbar = $true
        $dialog.FormBorderStyle = 'FixedDialog'
        $dialog.MaximizeBox = $false
        $dialog.MinimizeBox = $false
        $dialog.TopMost = $true
        $message = [System.Windows.Forms.Label]::new()
        $message.SetBounds(20, 18, 480, 74)
        $message.Text = "Codex 已运行，但状态栏需要的调试端口或本次代理设置未生效。更新后重新打开 Codex 时可能发生这种情况。`r`n`r`n重启可能打断正在运行的任务，请先保存工作。"
        $restart = [System.Windows.Forms.Button]::new()
        $restart.Text = '重启 Codex 并恢复状态栏'
        $restart.SetBounds(210, 104, 200, 30)
        $restart.DialogResult = 'OK'
        $cancel = [System.Windows.Forms.Button]::new()
        $cancel.Text = '取消'
        $cancel.SetBounds(425, 104, 75, 30)
        $cancel.DialogResult = 'Cancel'
        $dialog.CancelButton = $cancel
        $dialog.Controls.AddRange(@($message, $restart, $cancel))
        $cancel.Select()
        $dialog.Add_Shown({
            $dialog.Activate()
            Write-LauncherState ("recovery-shown visible={0} state={1}" -f $dialog.Visible, $dialog.WindowState)
        })
        $dialog.Add_Activated({ Write-LauncherState 'recovery-activated' })
        $confirmed = $dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK
        if ($confirmed) { Write-LauncherState 'recovery-confirmed' } else { Write-LauncherState 'recovery-cancelled' }
        return $confirmed
    } finally {
        $dialog.Dispose()
    }
}

try {
Write-LauncherState 'started'
$app = Get-AppxPackage -Name OpenAI.Codex
if (-not $app) { throw '找不到 Codex Desktop 的 Microsoft Store 版本。' }
$node = Get-Command node.exe -ErrorAction Stop
$version = (& $node.Source --version).TrimStart('v').Split('.')[0]
if ([int]$version -lt 22) { throw '需要 Node.js 22 或更新版本。' }
function Get-CodexMain {
    $sessionId = (Get-Process -Id $PID).SessionId
    $exe = Join-Path $app.InstallLocation 'app\ChatGPT.exe'
    Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" | Where-Object { $_.SessionId -eq $sessionId -and $_.ExecutablePath -eq $exe -and $_.CommandLine -notmatch '--type=' }
}
$main = @(Get-CodexMain)
$proxy = Get-LauncherProxy
if ($proxy.Enabled) {
    Write-LauncherState 'proxy-enabled'
} else {
    Write-LauncherState 'proxy-disabled'
}
try { $endpoint = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 -NoProxy } catch { $endpoint = $null }
$proxyMismatch = $false
if ($endpoint) {
    $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction Stop
    if ($main.Count -eq 0 -or $listener.OwningProcess -notin $main.ProcessId) { throw '调试端口已被其他进程占用，未启动状态栏。' }
    $owner = $main | Where-Object { $_.ProcessId -eq $listener.OwningProcess } | Select-Object -First 1
    if (-not (Test-CodexProxyMatches $owner.CommandLine $proxy.Url)) {
        Write-LauncherState 'proxy-mismatch'
        $proxyMismatch = $true
        $endpoint = $null
    }
}
if ($endpoint) {
    Write-LauncherState 'debug-port-ready'
    if ($proxy.Enabled) { Write-LauncherState 'proxy-active' }
} elseif ($main.Count -gt 0) {
    if (-not $proxyMismatch -and (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) {
        throw "端口 $Port 已被占用或没有响应。未重启 Codex。"
    }
    if (-not (Show-RecoveryPrompt)) { return }
    $current = @(Get-CodexMain)
    if ($current.Count -gt 0) {
        if ($main.Count -ne 1 -or $current.Count -ne 1 -or $current[0].ProcessId -ne $main[0].ProcessId -or $current[0].CreationDate -ne $main[0].CreationDate) {
            throw 'Codex 进程已变化，没有关闭任何窗口；请重新打开启动器。'
        }
        $process = Get-Process -Id $current[0].ProcessId -ErrorAction SilentlyContinue
        if ($process -and (-not $process.CloseMainWindow() -or -not $process.WaitForExit(8000))) {
            throw 'Codex 未能正常退出。请从 Codex 菜单彻底退出，再点击「Codex 状态栏」。未强制结束进程。'
        }
    }
    if (@(Get-CodexMain).Count -gt 0) { throw 'Codex 仍在运行，请彻底退出后重试。' }
}
if (-not $endpoint) {
    $activateArgs = @{ Port = $Port }
    if ($proxy.Enabled) {
        $activateArgs.ProxyUrl = $proxy.Url
    }
    $null = & (Join-Path $PSScriptRoot 'activate-codex.ps1') @activateArgs
    $deadline = (Get-Date).AddSeconds(60)
    do {
        Start-Sleep -Seconds 2
        try { $endpoint = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 -NoProxy } catch { $endpoint = $null }
    } while (-not $endpoint -and (Get-Date) -lt $deadline)
    if (-not $endpoint) { throw 'Codex 调试端口启动超时。' }
    $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction Stop
    $started = @(Get-CodexMain)
    if ($listener.OwningProcess -notin $started.ProcessId) { throw '调试端口的进程不是 Codex，状态栏未启动。' }
    $owner = $started | Where-Object { $_.ProcessId -eq $listener.OwningProcess } | Select-Object -First 1
    if (-not (Test-CodexProxyMatches $owner.CommandLine $proxy.Url)) {
        Write-LauncherState 'proxy-mismatch-after-launch'
        throw 'Codex 已启动，但代理启动参数与当前设置不一致，状态栏未启动。'
    }
    if ($proxy.Enabled) { Write-LauncherState 'proxy-active' }
}
$script = Join-Path $PSScriptRoot 'codex-statusbar.mjs'
$exists = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($script) -and $_.CommandLine -match "--port\s+$Port(\s|$)" }
if (-not $exists) {
    $nodeArgs = @('"'+$script+'"','--port',"$Port",'--interval','3000')
    if ($DiagnosticLog) { $nodeArgs += '--diagnostic-log' }
    Start-Process -FilePath $node.Source -ArgumentList $nodeArgs -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
}
Write-LauncherState 'worker-ready'
} catch {
    Write-LauncherState 'launch-error'
    Add-Type -AssemblyName System.Windows.Forms
    $null = [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Codex 状态栏', 'OK', 'Warning')
    throw
}
