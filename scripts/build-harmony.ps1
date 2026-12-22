param(
    [string]$DevEcoRoot = $(if ($env:DEVECO_STUDIO_HOME) { $env:DEVECO_STUDIO_HOME } else { 'D:\qiqi_me\HarmonyOS\tools\DevEcoStudio' }),
    [ValidateSet('store', 'oss')][string]$Edition = 'oss',
    [ValidateSet('hap', 'app')][string]$PackageType = 'hap',
    [switch]$Unsigned,
    [string]$DevUrl = ''
)
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath $DevEcoRoot)) {
    throw "DevEco Studio not found at '$DevEcoRoot'. Pass -DevEcoRoot or set DEVECO_STUDIO_HOME."
}
$projectRoot = Split-Path -Parent $PSScriptRoot
$Edition = $Edition.ToLowerInvariant()
$PackageType = $PackageType.ToLowerInvariant()
$localRoot = Join-Path $projectRoot '.local'
New-Item -ItemType Directory -Path $localRoot -Force | Out-Null
$buildId = [guid]::NewGuid().ToString('N').Substring(0, 12)
$stage = Join-Path $localRoot "harmony-$Edition-$buildId"
$mode = if ($Unsigned) { 'unsigned' } else { 'local' }
Push-Location $projectRoot
try {
    if ($DevUrl) {
        & node scripts/stage-harmony.mjs $Edition $stage $mode $DevUrl
    } else {
        & node scripts/stage-harmony.mjs $Edition $stage $mode
    }
    if ($LASTEXITCODE -ne 0) { throw 'HarmonyOS project staging failed.' }
} finally {
    Pop-Location
}

$env:JAVA_HOME = Join-Path $DevEcoRoot 'jbr'
$env:DEVECO_SDK_HOME = Join-Path $DevEcoRoot 'sdk'
$env:HVIGOR_USER_HOME = Join-Path (Split-Path -Parent $DevEcoRoot) 'Cache\hvigor'
New-Item -ItemType Directory -Path $env:HVIGOR_USER_HOME -Force | Out-Null
$env:PATH = (Join-Path $DevEcoRoot 'tools\node') + ';' + (Join-Path $DevEcoRoot 'tools\ohpm\bin') + ';' + $env:PATH
$hvigor = Join-Path $DevEcoRoot 'tools\hvigor\bin\hvigorw.bat'
Push-Location $stage
try {
    if ($PackageType -eq 'app') {
        & $hvigor --mode project -p product=default -p buildMode=release assembleApp --no-daemon --offline
        $outputs = Join-Path $stage 'build\outputs\default'
    } else {
        & $hvigor --mode module -p product=default -p module=entry@default assembleHap --no-daemon --offline
        $outputs = Join-Path $stage 'entry\build\default\outputs\default'
    }
    if ($LASTEXITCODE -ne 0) { throw 'HarmonyOS build failed.' }
    $packages = @(Get-ChildItem -LiteralPath $outputs -File -Filter "*.$PackageType")
    $artifact = $packages | Where-Object Name -Match '-signed\.' | Select-Object -First 1
    $status = 'signed'
    if (!$artifact) {
        $artifact = $packages | Where-Object Name -Match '-unsigned\.' | Select-Object -First 1
        $status = 'unsigned'
    }
    if (!$artifact) { throw "Missing $PackageType output in $outputs." }
    if ($Unsigned -and $status -ne 'unsigned') { throw 'Unexpected signed artifact.' }
    $suffix = if ($DevUrl) { "dev-$status" } else { $status }
    $target = Join-Path $localRoot "codesip-$Edition-$suffix.$PackageType"
    Copy-Item -LiteralPath $artifact.FullName -Destination $target -Force
    Write-Output "Built $target"
} finally {
    Pop-Location
}
