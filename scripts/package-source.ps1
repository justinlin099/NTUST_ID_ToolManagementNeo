param()
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$localRoot = Join-Path $projectRoot '.local'
$releaseRoot = Join-Path $projectRoot 'release'
New-Item -ItemType Directory -Path $localRoot, $releaseRoot -Force | Out-Null
$stamp = [guid]::NewGuid().ToString('N')
$stage = Join-Path $localRoot ('source-package-' + $stamp)
$temporary = Join-Path $localRoot ('source-package-' + $stamp + '.zip')
$output = Join-Path $releaseRoot ('ToolManagementNeo-' + $package.version + '-source.zip')
$folders = @('.github', 'src', 'scripts', 'tests', 'documentation', 'firmware')
$files = @('LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.md', 'package.json', 'package-lock.json', 'index.html', 'tsconfig.json', 'vite.config.ts', 'playwright.config.ts', '.gitattributes', '.gitignore', '.npmrc', '.prettierrc.json', '.prettierignore')
$expected = @{}
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    foreach ($folder in $folders) {
        $source = Join-Path $projectRoot $folder
        foreach ($entry in @(Get-ChildItem -LiteralPath $source -Recurse -Force)) {
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Source bundle does not follow reparse points.' }
        }
        Copy-Item -LiteralPath $source -Destination $stage -Recurse
    }
    foreach ($file in $files) { Copy-Item -LiteralPath (Join-Path $projectRoot $file) -Destination $stage }
    New-Item -ItemType Directory -Path (Join-Path $stage 'tools') | Out-Null
    $simulatorStage = Join-Path $stage 'tools\nfc-reader-simulator'
    New-Item -ItemType Directory -Path $simulatorStage | Out-Null
    foreach ($name in @('simulator.cjs', 'Start-Simulator.ps1')) {
        Copy-Item -LiteralPath (Join-Path $projectRoot ('tools\nfc-reader-simulator\' + $name)) -Destination $simulatorStage
    }
    foreach ($entry in @(Get-ChildItem -LiteralPath $stage -File -Recurse -Force)) {
        $relative = $entry.FullName.Substring($stage.Length + 1).Replace('\', '/')
        if ($relative -match '(^|/)(\.git/|\.env(?:\.|$)|\.local/|node_modules/|release/)|\.(db|sqlite|exe|vhdx?|pmf)$') { throw ('Private or binary file in source bundle: ' + $relative) }
        $expected[$relative] = (Get-FileHash -LiteralPath $entry.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    $stagedFiles = @(Get-ChildItem -LiteralPath $stage -Force | Select-Object -ExpandProperty FullName)
    Compress-Archive -LiteralPath $stagedFiles -DestinationPath $temporary -CompressionLevel Optimal
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($temporary)
    try {
        $verified = 0
        foreach ($entry in $zip.Entries) {
            $relative = $entry.FullName.Replace('\', '/')
            if ($relative.EndsWith('/')) { continue }
            if (-not $expected.ContainsKey($relative)) { throw ('Unexpected source ZIP entry: ' + $relative) }
            $stream = $entry.Open()
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
            finally { $stream.Dispose(); $sha.Dispose() }
            if ($hash -ne $expected[$relative]) { throw ('Source ZIP content mismatch: ' + $relative) }
            $verified++
        }
        if ($verified -ne $expected.Count) { throw 'Source ZIP is incomplete.' }
    } finally { $zip.Dispose() }
    Move-Item -LiteralPath $temporary -Destination $output -Force
    $result = [ordered]@{ checkedAt=(Get-Date).ToUniversalTime().ToString('o'); version=$package.version; path=$output; sourceFiles=$expected.Count; matchedFiles=$verified; sha256=(Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant(); privateDataPathsFound=0 }
    New-Item -ItemType Directory -Path (Join-Path $localRoot 'validation') -Force | Out-Null
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $localRoot 'validation\source-package.json') -Encoding UTF8
    $result | ConvertTo-Json
} finally {
    $resolvedStage = [IO.Path]::GetFullPath($stage)
    $resolvedLocal = [IO.Path]::GetFullPath($localRoot).TrimEnd('\') + '\'
    if (-not $resolvedStage.StartsWith($resolvedLocal, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolvedStage) -ne ('source-package-' + $stamp)) { throw 'Unsafe source staging cleanup path.' }
    if (Test-Path -LiteralPath $resolvedStage) { Remove-Item -LiteralPath $resolvedStage -Recurse -Force }
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
}
