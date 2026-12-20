param([Parameter(Mandatory=$true)][int]$AppProcessId, [Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class DesktopDialogNative {
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, string text, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
"@
$deadline = [DateTime]::UtcNow.AddSeconds(20)
$pidCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $AppProcessId)
$nameCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '保存 CodeSip 文件')
$dialogCondition = New-Object System.Windows.Automation.AndCondition($pidCondition, $nameCondition)
$dialog = $null
while ([DateTime]::UtcNow -lt $deadline) {
    try {
        $dialog = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $dialogCondition)
        if ($null -ne $dialog) { break }
    } catch [System.Runtime.InteropServices.COMException] {
        Start-Sleep -Milliseconds 100
        continue
    }
    Start-Sleep -Milliseconds 100
}
if ($null -eq $dialog) { throw 'The application save dialog did not open.' }
# On recent Windows builds the filename Edit is exposed as a Pane without ValuePattern.
# Address its native HWND, scoped to this test process and the known save dialog.
$hostCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'FileNameControlHost')
$fieldHost = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $hostCondition)
if ($null -eq $fieldHost) { throw 'The filename host was not found.' }
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$edit = $walker.GetFirstChild($fieldHost)
while ($null -ne $edit -and $edit.Current.ClassName -ne 'Edit') { $edit = $walker.GetNextSibling($edit) }
if ($null -eq $edit -or $edit.Current.NativeWindowHandle -eq 0) { throw 'The filename Edit handle was not found.' }
$editHandle = [IntPtr]$edit.Current.NativeWindowHandle
[uint32]$owningProcess = 0
[void][DesktopDialogNative]::GetWindowThreadProcessId($editHandle, [ref]$owningProcess)
if ($owningProcess -ne $AppProcessId) { throw 'Unexpected save dialog process.' }
[UIntPtr]$sendResult = [UIntPtr]::Zero
$sent = [DesktopDialogNative]::SendMessageTimeout($editHandle, 0x000C, [IntPtr]::Zero, $Destination, 2, 5000, [ref]$sendResult)
if ($sent -eq [IntPtr]::Zero) { throw 'Could not enter the synthetic destination.' }
$saveHandle = [DesktopDialogNative]::GetDlgItem([IntPtr]$dialog.Current.NativeWindowHandle, 1)
if ($saveHandle -eq [IntPtr]::Zero) { throw 'The native save button was not found.' }
if (-not [DesktopDialogNative]::PostMessage($saveHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not confirm the save dialog.' }
Write-Output 'Confirmed the synthetic file save dialog.'
