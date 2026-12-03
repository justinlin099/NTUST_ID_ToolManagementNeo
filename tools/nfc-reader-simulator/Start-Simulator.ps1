param([string]$RuntimePath, [string]$OutputDir = (Join-Path $PSScriptRoot 'output'))
$ErrorActionPreference = 'Stop'
if (-not $RuntimePath) {
    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($node) { $RuntimePath = $node.Source }
    else {
        $shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Tool Management Neo.lnk'
        if (-not (Test-Path -LiteralPath $shortcut)) { throw '請用 -RuntimePath 指定 node.exe 或新版 Tool Management Neo.exe。' }
        $RuntimePath = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut).TargetPath
    }
}
$runtime = [IO.Path]::GetFullPath($RuntimePath)
if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) { throw '找不到執行環境。' }
$script = Join-Path $PSScriptRoot 'simulator.cjs'
$start = New-Object Diagnostics.ProcessStartInfo
$start.FileName = $runtime
$start.Arguments = '"' + $script + '" "' + [IO.Path]::GetFullPath($OutputDir) + '"'
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1'
$process = [Diagnostics.Process]::Start($start)
Write-Output ('Simulator PID: ' + $process.Id)
Write-Output ('Connection info: ' + (Join-Path ([IO.Path]::GetFullPath($OutputDir)) 'connection.json'))
