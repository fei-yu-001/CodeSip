param([switch]$Install)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
if ($env:OS -ne 'Windows_NT') { throw 'Build the Windows desktop app on Windows.' }
Push-Location -LiteralPath $taskRoot
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Production Web app build failed.' }
    dotnet restore desktop/windows/CodeSip.Desktop.csproj --locked-mode --nologo
    if ($LASTEXITCODE -ne 0) { throw 'Desktop dependency restore failed.' }
    dotnet build desktop/windows/CodeSip.Desktop.csproj --configuration Release --no-restore --nologo
    if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed.' }
    $buildRoot = Join-Path $taskRoot 'desktop/windows/bin/Release/net48'
    $packageRoot = Join-Path $taskRoot 'dist/desktop/win-x64'
    New-Item -ItemType Directory -Path $packageRoot -Force | Out-Null
    $names = @('CodeSip.exe', 'CodeSip.exe.config', 'Microsoft.Web.WebView2.Core.dll',
        'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')
    foreach ($name in $names) {
        Copy-Item -LiteralPath (Join-Path $buildRoot $name) -Destination (Join-Path $packageRoot $name) -Force
    }
    Copy-Item -LiteralPath (Join-Path $taskRoot 'LICENSE') -Destination (Join-Path $packageRoot 'LICENSE') -Force
    Copy-Item -LiteralPath (Join-Path $taskRoot 'desktop/README.md') -Destination (Join-Path $packageRoot 'README.md') -Force
    Copy-Item -LiteralPath (Join-Path $taskRoot 'desktop/THIRD-PARTY-NOTICES.txt') -Destination (Join-Path $packageRoot 'THIRD-PARTY-NOTICES.txt') -Force
    $webRoot = Join-Path $packageRoot 'www'
    if (Test-Path -LiteralPath $webRoot) { Remove-Item -LiteralPath $webRoot -Recurse -Force }
    New-Item -ItemType Directory -Path $webRoot -Force | Out-Null
    Copy-Item -Path (Join-Path $taskRoot 'dist/web/*') -Destination $webRoot -Recurse -Force
    $names += @('LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.txt')
    $names += @(Get-ChildItem -LiteralPath $webRoot -File -Recurse | ForEach-Object {
        'www/' + $_.FullName.Substring($webRoot.Length).TrimStart([char[]]@('\', '/')).Replace('\', '/')
    })
    $entries = @($names | ForEach-Object {
        $path = Join-Path $packageRoot $_
        [ordered]@{ name = $_; sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant(); bytes = (Get-Item -LiteralPath $path).Length }
    })
    [xml]$project = Get-Content -LiteralPath desktop/windows/CodeSip.Desktop.csproj
    $version = [string]$project.Project.PropertyGroup.Version
    $manifest = [ordered]@{ product = 'CodeSip'; version = $version; architecture = 'x64'; files = $entries }
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $packageRoot 'manifest.json') -Encoding UTF8
    $zip = Join-Path $taskRoot "dist/CodeSip-Desktop-$version-win-x64.zip"
    $archiveFiles = @($names + @('manifest.json') | ForEach-Object { Join-Path $packageRoot $_ })
    Compress-Archive -LiteralPath $archiveFiles -DestinationPath $zip -Force
    Write-Host "Desktop package: $zip"
    Write-Host ('Package size: {0:N2} MiB' -f ((Get-Item -LiteralPath $zip).Length / 1MB))
    if ($Install) { & (Join-Path $PSScriptRoot 'install-desktop.ps1') }
} finally { Pop-Location }
