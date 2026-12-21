param([switch]$Uninstall, [switch]$Repair)
$ErrorActionPreference = 'Stop'
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'Codex 状态栏.lnk'
$launcher = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'start.ps1')).Path
$wsh = New-Object -ComObject WScript.Shell
$existing = Test-Path -LiteralPath $shortcutPath
if ($existing -and ($Repair -or $Uninstall)) {
    $installed = $wsh.CreateShortcut($shortcutPath)
    $match = [regex]::Match($installed.Arguments, '(?i)(?:^|\s)-File\s+"([^"]+)"(?:\s|$)')
    $installedPath = if ($match.Success -and (Test-Path -LiteralPath $match.Groups[1].Value -PathType Leaf)) {
        (Get-FileHash -LiteralPath $match.Groups[1].Value).Path
    }
    if ($installedPath -ne $launcher) { throw '同名快捷方式不属于此安装，未更改。' }
}
if ($Uninstall) {
    if ($existing) {
        Remove-Item -LiteralPath $shortcutPath
        Write-Host "已移除快捷方式：$shortcutPath"
    }
    & node (Join-Path $PSScriptRoot 'codex-statusbar.mjs') --stop
    exit
}
if (-not (Get-AppxPackage -Name OpenAI.Codex)) { throw '需要 Microsoft Store 版 Codex Desktop。' }
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { throw '需要 Node.js 22 或更新版本。' }
if ($existing -and -not $Repair) { throw "快捷方式已存在，未覆盖：$shortcutPath。可用 -Repair 更新此安装自己的快捷方式。" }
$app = Get-AppxPackage -Name OpenAI.Codex
$pwsh = Get-Command pwsh.exe -ErrorAction Stop
$link = $wsh.CreateShortcut($shortcutPath)
$launcherOptions = ''
if ($existing) { $launcherOptions = $link.Arguments.Substring($match.Index + $match.Length).Trim() }
$link.TargetPath = $pwsh.Source
$link.Arguments = ('-NoProfile -STA -ExecutionPolicy Bypass -File "' + $launcher + '" ' + $launcherOptions).TrimEnd()
$link.WorkingDirectory = [IO.Path]::GetDirectoryName($launcher)
$link.IconLocation = (Join-Path $app.InstallLocation 'app\ChatGPT.exe') + ',0'
$link.Description = 'Codex Desktop 与输入框状态栏'
$link.WindowStyle = 1
$link.Save()
Write-Host "快捷方式已就绪：$shortcutPath"
