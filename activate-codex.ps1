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
    $exe = Join-Path $app.InstallLocation 'app\ChatGPT.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "找不到 Codex 可执行文件：$exe" }

    # 直接启动真实 EXE 才能让 Electron 与它拉起的 codex.exe 继承进程级代理环境变量。
    # Chromium 自身的网络栈不读取 HTTP(S)_PROXY，因此同时传代理启动参数并保留调试端口。
    $process = [Diagnostics.Process]::Start((New-CodexProxyStartInfo -Exe $exe -Port $Port -ProxyUrl $ProxyUrl))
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
