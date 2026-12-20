param(
    [string]$JavaHome = 'D:\ruangong\java\jdk-21',
    [string]$KeystorePath = '',
    [string]$Alias = 'codesip',
    [string]$DName = 'CN=CodeSip, OU=CodeSip, O=CodeSip, C=CN',
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (!$KeystorePath) { $KeystorePath = Join-Path $projectRoot '.local\android-signing\codesip-release.jks' }
$KeystorePath = [System.IO.Path]::GetFullPath($KeystorePath)
$propertiesPath = Join-Path $projectRoot 'android\keystore.properties'
if ((Test-Path -LiteralPath $KeystorePath) -and !$Force) {
    throw "Keystore already exists: $KeystorePath. Use -Force to replace it."
}
if ((Test-Path -LiteralPath $propertiesPath) -and !$Force) {
    throw "Signing properties already exist: $propertiesPath. Use -Force to replace them."
}
$keytool = Join-Path $JavaHome 'bin\keytool.exe'
if (!(Test-Path -LiteralPath $keytool)) { throw "Missing keytool: $keytool" }
New-Item -ItemType Directory -Path (Split-Path -Parent $KeystorePath) -Force | Out-Null
New-Item -ItemType Directory -Path (Split-Path -Parent $propertiesPath) -Force | Out-Null
$alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$buffer = New-Object byte[] 32
$rng.GetBytes($buffer)
$password = -join ($buffer | ForEach-Object { $alphabet[$_ % $alphabet.Length] })
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$keytoolOutput = & $keytool -genkeypair -keystore $KeystorePath -storetype PKCS12 -alias $Alias `
    -keyalg RSA -keysize 2048 -validity 10000 -storepass $password -keypass $password `
    -dname $DName 2>&1
$keytoolCode = $LASTEXITCODE
$ErrorActionPreference = $previous
if ($keytoolCode -ne 0) { throw "keytool failed to generate the keystore: $($keytoolOutput | Out-String)" }
$rootPrefix = $projectRoot.TrimEnd('\') + '\'
if ($KeystorePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    $storeFile = '../' + $KeystorePath.Substring($rootPrefix.Length).Replace('\', '/')
} else {
    $storeFile = $KeystorePath.Replace('\', '/')
}
$lines = @(
    "storeFile=$storeFile",
    "storePassword=$password",
    "keyAlias=$Alias",
    "keyPassword=$password"
)
Set-Content -LiteralPath $propertiesPath -Value $lines -Encoding Ascii
Write-Output "Keystore: $KeystorePath"
Write-Output "Signing properties: $propertiesPath (password stored, not printed)"
Write-Output 'Next: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-android.ps1 -Mode release'
