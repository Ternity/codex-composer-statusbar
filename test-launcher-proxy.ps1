$ErrorActionPreference = 'Stop'

# Load only pure helpers: never start, stop, or reconfigure the desktop app.
foreach ($item in @(
    @{ File = 'start.ps1'; Name = 'Test-CodexProxyMatches' },
    @{ File = 'activate-codex.ps1'; Name = 'New-CodexProxyStartInfo' }
)) {
    $tokens = $null
    $errors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $item.File), [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw "Could not parse $($item.File)" }
    $definition = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $item.Name }, $false)
    if (-not $definition) { throw "Missing $($item.Name)" }
    . ([scriptblock]::Create($definition.Extent.Text))
}

function Assert([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

$base = '"C:\Program Files\Codex\ChatGPT.exe" --remote-debugging-port=9224'
$proxy = 'http://proxy.invalid:7890'
Assert (Test-CodexProxyMatches $base '') 'Default launch must match disabled proxy.'
Assert (-not (Test-CodexProxyMatches $base $proxy)) 'Enabling a proxy needs a restart.'
Assert (-not (Test-CodexProxyMatches "$base --proxy-server=$proxy" '')) 'Disabling a proxy needs a restart.'
Assert (Test-CodexProxyMatches "$base `"--proxy-server=$proxy`"" $proxy) 'Exact quoted argument must match.'
Assert (-not (Test-CodexProxyMatches "$base --proxy-server=${proxy}1" $proxy)) 'A different port must not match.'
Assert (-not (Test-CodexProxyMatches "$base --proxy-server=$proxy --proxy-server=http://other.invalid:7890" $proxy)) 'Duplicate proxy flags must not match.'

$before = @{}
$names = @('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY')
foreach ($name in $names) { $before[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$info = New-CodexProxyStartInfo -Exe (Join-Path $PSHOME 'pwsh.exe') -Port 9224 -ProxyUrl $proxy
foreach ($name in $names) {
    Assert ([Environment]::GetEnvironmentVariable($name, 'Process') -ceq $before[$name]) "Parent variable changed: $name"
    if ($name -ne 'NO_PROXY') { Assert ($info.Environment[$name] -ceq $proxy) "Missing child variable: $name" }
}
Assert ($info.Environment['NO_PROXY'] -eq 'localhost,127.0.0.1,::1') 'Child must bypass loopback.'
Assert ($info.ArgumentList -contains '--proxy-bypass-list=localhost;127.0.0.1;[::1]') 'Chromium must bypass loopback.'
Assert ($info.ArgumentList -contains "--proxy-server=$proxy") 'Missing Chromium proxy argument.'
Write-Host 'PASS: proxy enable/disable/change detection and child-only environment'
