param(
    [ValidateRange(1024,65535)][int]$Port = 9224,
    [string]$ProxyUrl = ''
)
$ErrorActionPreference = 'Stop'

function New-CodexProxyStartInfo([string]$Exe, [int]$Port, [string]$ProxyUrl) {
    if ($ProxyUrl -notmatch '^(?:https?|socks5h?)://(?:[a-z0-9._-]+|\[[a-f0-9:.]+\]):[0-9]{1,5}$') {
        throw '代理地址格式无效；不支持认证凭据。'
    }

    $startInfo = [Diagnostics.ProcessStartInfo]::new($Exe)
    $startInfo.UseShellExecute = $false
    $startInfo.WorkingDirectory = Split-Path -LiteralPath $Exe
    $startInfo.Environment['HTTP_PROXY'] = $ProxyUrl
    $startInfo.Environment['HTTPS_PROXY'] = $ProxyUrl
    $startInfo.Environment['ALL_PROXY'] = $ProxyUrl
    $startInfo.Environment['NO_PROXY'] = 'localhost,127.0.0.1,::1'
    $startInfo.ArgumentList.Add("--remote-debugging-port=$Port")
    $startInfo.ArgumentList.Add("--proxy-server=$ProxyUrl")
    $startInfo.ArgumentList.Add('--proxy-bypass-list=localhost;127.0.0.1;[::1]')
    return $startInfo
}

if ($ProxyUrl) {
    $app = Get-AppxPackage -Name OpenAI.Codex
    if (-not $app) { throw '找不到 Codex Desktop 的 Microsoft Store 版本。' }
    $aliasPath = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\chatgpt-desktop.exe'
    if (-not (Test-Path -LiteralPath $aliasPath -PathType Leaf)) {
        throw '找不到 chatgpt-desktop.exe。请在 Windows 设置的“应用执行别名”中启用 ChatGPT。'
    }

    # 通过应用执行别名保留 Skydive 所需的 MSIX 包身份，并传入仅供子进程使用的代理环境。
    $startInfo = New-CodexProxyStartInfo -Exe $aliasPath -Port $Port -ProxyUrl $ProxyUrl
    $startInfo.WorkingDirectory = Join-Path $app.InstallLocation 'app'
    $process = [Diagnostics.Process]::Start($startInfo)
    $process.Dispose()
    return
}

if (-not ('CodexStatusbarActivation' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
    int ActivateApplication([In] string appUserModelId, [In] string arguments, [In] int options, [Out] out uint processId);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
class ApplicationActivationManager {}
public static class CodexStatusbarActivation {
    public static uint Activate(string id, string args) {
        uint pid;
        int result = ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(id, args, 0, out pid);
        if (result != 0) Marshal.ThrowExceptionForHR(result);
        return pid;
    }
}
'@
}
[CodexStatusbarActivation]::Activate('OpenAI.Codex_2p2nqsd0c76g0!App', "--remote-debugging-port=$Port")
