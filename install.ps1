param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'Codex 状态栏.lnk'
$launcher = Join-Path $PSScriptRoot 'start.ps1'
if ($Uninstall) {
    if (Test-Path -LiteralPath $shortcutPath) {
        $existing = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
        if (-not $existing.Arguments.Contains($launcher)) { throw '同名快捷方式不属于此安装，未删除。' }
        Remove-Item -LiteralPath $shortcutPath
        Write-Host "已移除快捷方式：$shortcutPath"
    }
    & node (Join-Path $PSScriptRoot 'codex-statusbar.mjs') --stop
    exit
}
if (-not (Get-AppxPackage -Name OpenAI.Codex)) { throw '需要 Microsoft Store 版 Codex Desktop。' }
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { throw '需要 Node.js 22 或更新版本。' }
if (Test-Path -LiteralPath $shortcutPath) { throw "快捷方式已存在，未覆盖：$shortcutPath" }
$app = Get-AppxPackage -Name OpenAI.Codex
$pwsh = Get-Command pwsh.exe -ErrorAction Stop
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
$link.TargetPath = $pwsh.Source
$link.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $launcher + '"'
$link.WorkingDirectory = $PSScriptRoot
$link.IconLocation = (Join-Path $app.InstallLocation 'app\ChatGPT.exe') + ',0'
$link.Description = 'Codex Desktop 与输入框状态栏'
$link.WindowStyle = 1
$link.Save()
Write-Host "已创建：$shortcutPath"
