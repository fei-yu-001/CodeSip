param(
    [string]$AndroidToolsRoot = $(if ($env:CODESIP_ANDROID_TOOLS) { $env:CODESIP_ANDROID_TOOLS } else { 'D:\qiqi_me\HarmonyOS\tools\Android' }),
    [string]$JavaHome = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'D:\ruangong\java\jdk-21' }),
    [ValidateSet('debug', 'release')][string]$Mode = 'debug',
    [switch]$SkipStage
)
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath $AndroidToolsRoot)) {
    throw "Android tools root not found at '$AndroidToolsRoot'. Pass -AndroidToolsRoot or set CODESIP_ANDROID_TOOLS."
}
$projectRoot = Split-Path -Parent $PSScriptRoot
$env:JAVA_HOME = $JavaHome
$env:ANDROID_HOME = Join-Path $AndroidToolsRoot 'sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:GRADLE_USER_HOME = Join-Path $AndroidToolsRoot 'cache\gradle'
$env:ANDROID_USER_HOME = Join-Path $AndroidToolsRoot 'cache\android-user'
New-Item -ItemType Directory -Path $env:GRADLE_USER_HOME -Force | Out-Null
New-Item -ItemType Directory -Path $env:ANDROID_USER_HOME -Force | Out-Null
$env:PATH = (Join-Path $JavaHome 'bin') + ';' + (Join-Path $env:ANDROID_HOME 'platform-tools') + ';' + $env:PATH
Push-Location $projectRoot
try {
    if (!$SkipStage) {
        & node scripts/stage-android.mjs
        if ($LASTEXITCODE -ne 0) { throw 'Android asset staging failed.' }
    }
    $gradle = Join-Path $AndroidToolsRoot 'gradle-8.9\bin\gradle.bat'
    Push-Location (Join-Path $projectRoot 'android')
    try {
        if ($Mode -eq 'release') {
            & $gradle assembleRelease --no-daemon
        } else {
            & $gradle assembleDebug --no-daemon
        }
        if ($LASTEXITCODE -ne 0) { throw 'Android build failed.' }
    } finally {
        Pop-Location
    }
    $localRoot = Join-Path $projectRoot '.local'
    New-Item -ItemType Directory -Path $localRoot -Force | Out-Null
    if ($Mode -eq 'release') {
        $signed = Join-Path $projectRoot 'android\app\build\outputs\apk\release\app-release.apk'
        $unsigned = Join-Path $projectRoot 'android\app\build\outputs\apk\release\app-release-unsigned.apk'
        if (Test-Path -LiteralPath $signed) {
            $artifact = $signed
            $target = Join-Path $localRoot 'codesip-android-release.apk'
            $status = 'signed'
        } elseif (Test-Path -LiteralPath $unsigned) {
            $artifact = $unsigned
            $target = Join-Path $localRoot 'codesip-android-release-unsigned.apk'
            $status = 'unsigned'
        } else {
            throw 'Missing release APK output.'
        }
    } else {
        $artifact = Join-Path $projectRoot 'android\app\build\outputs\apk\debug\app-debug.apk'
        $target = Join-Path $localRoot 'codesip-android-debug.apk'
        $status = 'debug-signed'
    }
    if (!(Test-Path -LiteralPath $artifact)) { throw "Missing APK: $artifact" }
    Copy-Item -LiteralPath $artifact -Destination $target -Force
    Write-Output "Built $target ($status)"
} finally {
    Pop-Location
}
