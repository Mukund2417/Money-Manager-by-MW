param(
    [string]$OutputDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist')
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$siteRoot = Join-Path $repoRoot 'site'
$outputFullPath = [System.IO.Path]::GetFullPath($OutputDirectory)
$expectedOutput = [System.IO.Path]::GetFullPath((Join-Path $repoRoot 'dist'))

if ($outputFullPath -ne $expectedOutput) {
    throw 'OutputDirectory must be the repository dist directory.'
}

# Paths are relative to site/ and are preserved in dist/.
$publicFiles = @(
    'index.html', '404.html', 'guide.html', 'offline.html', 'sw.js', 'manifest.webmanifest', '_headers', '_routes.json',
    'css/palette.css', 'css/style.css', 'css/dashboard.css', 'css/ledger.css', 'css/features.css', 'css/groups.css',
    'js/group-ledger.js', 'js/groups.js',
    'js/config.js', 'js/offline.js', 'js/security.js', 'js/planning.js', 'js/ledger.js', 'js/dashboard.js', 'js/reports.js', 'js/app.js',
    'js/Roboto.OFL.txt', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
)
$vendorFiles = @{
    'js/qrcode.js' = 'node_modules/qrcode-generator/dist/qrcode.js'
    'js/pdfmake.min.js' = 'node_modules/pdfmake/build/pdfmake.min.js'
    'js/vfs_fonts.js' = 'node_modules/pdfmake/build/vfs_fonts.js'
    'js/pdfmake.LICENSE.txt' = 'node_modules/pdfmake/LICENSE'
}
foreach ($source in $vendorFiles.Values) {
    if (-not (Test-Path -LiteralPath (Join-Path $repoRoot $source) -PathType Leaf)) {
        throw "Missing dependency: $source. Run npm ci --ignore-scripts before building."
    }
}
foreach ($file in $publicFiles) {
    $source = Join-Path $siteRoot $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Required public file is missing: $file"
    }
}

$config = Get-Content -Raw -LiteralPath (Join-Path $siteRoot 'js/config.js')
if ($config -match '(?i)(sb_secret_|service_role|postgres(?:ql)?://|-----BEGIN .*PRIVATE KEY-----)') {
    throw 'A private credential pattern was found in site/js/config.js. Remove it and rotate the exposed credential.'
}

if (Test-Path -LiteralPath $outputFullPath) {
    if ((Get-Item -LiteralPath $outputFullPath).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Refusing to rebuild a linked dist directory.'
    }
    Remove-Item -LiteralPath $outputFullPath -Recurse -Force
}
New-Item -ItemType Directory -Path $outputFullPath | Out-Null
foreach ($file in $publicFiles) {
    $destination = Join-Path $outputFullPath $file
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $siteRoot $file) -Destination $destination
}
foreach ($file in $vendorFiles.Keys) {
    Copy-Item -LiteralPath (Join-Path $repoRoot $vendorFiles[$file]) -Destination (Join-Path $outputFullPath $file)
}

$actualFiles = @(Get-ChildItem -LiteralPath $outputFullPath -File -Recurse -Force |
    ForEach-Object { $_.FullName.Substring($outputFullPath.Length + 1).Replace('\', '/') } |
    Sort-Object)
$expectedFiles = @(($publicFiles + @($vendorFiles.Keys)) | Sort-Object)
if (Compare-Object -ReferenceObject $expectedFiles -DifferenceObject $actualFiles -CaseSensitive) {
    throw 'Public output does not match the explicit file allowlist.'
}

Write-Output "Built public site with $($actualFiles.Count) allowlisted files at $outputFullPath"
