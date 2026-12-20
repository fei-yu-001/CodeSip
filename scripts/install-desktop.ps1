$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$packageRoot = Join-Path $taskRoot 'dist/desktop/win-x64'
$manifest = Get-Content -LiteralPath (Join-Path $packageRoot 'manifest.json') -Raw | ConvertFrom-Json
if ($manifest.product -ne 'CodeSip' -or $manifest.architecture -ne 'x64' -or $manifest.version -notmatch '^\d+\.\d+\.\d+$') {
    throw 'Unexpected desktop package.'
}
$required = @('CodeSip.exe', 'CodeSip.exe.config', 'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll', 'LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.txt')
$entries = @($manifest.files)
$names = @($entries | ForEach-Object { [string]$_.name })
if (($names | Select-Object -Unique).Count -ne $names.Count) { throw 'Duplicate desktop package paths.' }
foreach ($name in $required) {
    if ($names -cnotcontains $name) { throw "Missing package file: $name" }
}
$packagePrefix = [IO.Path]::GetFullPath($packageRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
foreach ($entry in $entries) {
    $name = [string]$entry.name
    if (($required -cnotcontains $name) -and
        (-not $name.StartsWith('www/', [StringComparison]::Ordinal) -or
         $name.Contains('\\') -or
         ($name.Split('/') -contains '..') -or
         ($name.Split('/') -contains '.'))) {
        throw "Unexpected desktop package path: $name"
    }
    $source = [IO.Path]::GetFullPath((Join-Path $packageRoot $name))
    if (-not $source.StartsWith($packagePrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Package path escapes its root: $name"
    }
    $item = Get-Item -LiteralPath $source -ErrorAction Stop
    $hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
    if ($hash -ine $entry.sha256 -or $item.Length -ne $entry.bytes) { throw "Package integrity check failed: $name" }
}
$exeHash = ($manifest.files | Where-Object name -eq 'CodeSip.exe').sha256.Substring(0, 12)
$programRoot = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs/CodeSip'))
$installRoot = Join-Path $programRoot "$($manifest.version)-$exeHash"
New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
foreach ($name in $names) {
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
