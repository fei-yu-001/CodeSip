$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$packageRoot = Join-Path $taskRoot 'dist/desktop/win-x64'
$manifest = Get-Content -LiteralPath (Join-Path $packageRoot 'manifest.json') -Raw | ConvertFrom-Json
if ($manifest.product -ne 'CodeSip' -or $manifest.architecture -ne 'x64' -or $manifest.version -notmatch '^\d+\.\d+\.\d+$') {
    throw 'Unexpected desktop package.'
}
$expected = @('CodeSip.exe', 'CodeSip.exe.config', 'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll', 'LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.txt')
if (@($manifest.files).Count -ne $expected.Count) { throw 'Unexpected desktop package files.' }
foreach ($name in $expected) {
    $entries = @($manifest.files | Where-Object { $_.name -ceq $name })
    if ($entries.Count -ne 1) { throw "Missing package file: $name" }
    $hash = (Get-FileHash -LiteralPath (Join-Path $packageRoot $name) -Algorithm SHA256).Hash
    if ($hash -ine $entries[0].sha256) { throw "Package hash mismatch: $name" }
}
$exeHash = ($manifest.files | Where-Object name -eq 'CodeSip.exe').sha256.Substring(0, 12)
$programRoot = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs/CodeSip'))
$installRoot = Join-Path $programRoot "$($manifest.version)-$exeHash"
New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
foreach ($name in $expected) {
    $target = Join-Path $installRoot $name
    if ((Test-Path -LiteralPath $target) -and
        (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ieq
        (Get-FileHash -LiteralPath (Join-Path $packageRoot $name) -Algorithm SHA256).Hash) { continue }
    Copy-Item -LiteralPath (Join-Path $packageRoot $name) -Destination $target -Force
}
$shortcutShell = New-Object -ComObject WScript.Shell
$desktopPath = [Environment]::GetFolderPath('Desktop')
$menuPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'CodeSip'
New-Item -ItemType Directory -Path $menuPath -Force | Out-Null
foreach ($shortcutPath in @((Join-Path $desktopPath 'CodeSip.lnk'), (Join-Path $menuPath 'CodeSip.lnk'))) {
    if (Test-Path -LiteralPath $shortcutPath) {
        $existing = $shortcutShell.CreateShortcut($shortcutPath)
        if (-not $existing.TargetPath.StartsWith($programRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Refusing to replace a shortcut for another program: $shortcutPath"
        }
    }
    $shortcut = $shortcutShell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $installRoot 'CodeSip.exe'
    $shortcut.WorkingDirectory = $installRoot
    $shortcut.IconLocation = (Join-Path $installRoot 'CodeSip.exe') + ',0'
    $shortcut.Description = 'CodeSip · 代码与学习笔记'
    $shortcut.Save()
}
Write-Host "Installed: $installRoot"
Write-Host "Desktop shortcut: $(Join-Path $desktopPath 'CodeSip.lnk')"
