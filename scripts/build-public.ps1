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

$publicFiles = @('index.html', 'style.css', 'palette.css', 'app.js', 'config.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', '_headers', '_routes.json', '404.html')
foreach ($file in $publicFiles) {
    $source = Join-Path $siteRoot $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Required public file is missing: $file"
    }
}

$config = Get-Content -Raw -LiteralPath (Join-Path $siteRoot 'config.js')
if ($config -match '(?i)(sb_secret_|service_role|postgres(?:ql)?://|-----BEGIN .*PRIVATE KEY-----)') {
    throw 'A private credential pattern was found in site/config.js. Remove it and rotate the exposed credential.'
}

if (Test-Path -LiteralPath $outputFullPath) {
    Remove-Item -LiteralPath $outputFullPath -Recurse -Force
}
New-Item -ItemType Directory -Path $outputFullPath | Out-Null
foreach ($file in $publicFiles) {
    Copy-Item -LiteralPath (Join-Path $siteRoot $file) -Destination (Join-Path $outputFullPath $file)
}

$actualFiles = @(Get-ChildItem -LiteralPath $outputFullPath -File | ForEach-Object Name | Sort-Object)
$expectedFiles = @($publicFiles | Sort-Object)
if (Compare-Object -ReferenceObject $expectedFiles -DifferenceObject $actualFiles) {
    throw 'Public output does not match the explicit file allowlist.'
}

Write-Output "Built public site with $($actualFiles.Count) allowlisted files at $outputFullPath"
