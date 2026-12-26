# UI Automation adapter for the two Windows common file dialogs in the smoke test.
param([int]$AppId, [ValidatePattern('^qa-[0-9a-f]{12}$')][string]$ProfileName)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$app = Get-Process -Id $AppId
$dir = Join-Path (Split-Path -Parent $PSScriptRoot) "artifacts\checks\$ProfileName"
if ($app.Path -ne (Join-Path $dir '中文 安装路径\GitHubNote\githubnote.exe')) { throw 'Unexpected QA application' }
$file = Join-Path $dir 'qa backup.json'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class QaFileWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr hwnd);
  [DllImport("user32.dll", EntryPoint="SendMessageW", CharSet=CharSet.Unicode)]
  static extern IntPtr SetText(IntPtr hwnd, int msg, IntPtr wParam, string text);
  [DllImport("user32.dll", EntryPoint="SendMessageW", CharSet=CharSet.Unicode)]
  static extern IntPtr GetText(IntPtr hwnd, int msg, IntPtr wParam, StringBuilder text);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);
  public static bool Fill(IntPtr edit, string path) {
    if (SetText(edit, 0x000c, IntPtr.Zero, path) == IntPtr.Zero) return false;
    var actual = new StringBuilder(path.Length+2);
    GetText(edit, 0x000d, (IntPtr)actual.Capacity, actual);
    return actual.ToString() == path;
  }
}
'@
$scope = [System.Windows.Automation.TreeScope]::Descendants
function Get-DialogControl([string]$Id, [string]$Class) {
  $match = [System.Windows.Automation.AndCondition]::new(
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,$Id),
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty,$Class)
  )
  $control = $dialog.FindFirst($scope, $match)
  if ($control -and $control.Current.ProcessId -eq $AppId) { return $control.Current.NativeWindowHandle }
}
try {
  for ($i = 0; $i -lt 100; $i++) {
    Start-Sleep -Milliseconds 120
    $app.Refresh()
    $handle = [QaFileWindow]::GetLastActivePopup($app.MainWindowHandle)
    if (!$handle -or $handle -eq $app.MainWindowHandle) { continue }
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
    if ($window.Current.ProcessId -ne $AppId -or $window.Current.ClassName -ne '#32770') { continue }
    $dialog = $window
    # On some WebView2 desktops UIA exposes both native controls as panes.
    $name = Get-DialogControl '1001' 'Edit'
    if (!$name) { $name = Get-DialogControl '1148' 'Edit' }
    $accept = Get-DialogControl '1' 'Button'
    if ($name -and $accept) {
      if (![QaFileWindow]::Fill($name, $file)) { throw 'File selection mismatch' }
      if (![QaFileWindow]::PostMessage($accept,0x00f5,0,0)) { throw 'Dialog submission failed' }
      exit 0
    }
  }
  if ($dialog) {
    $controls = $dialog.FindAll($scope, [System.Windows.Automation.Condition]::TrueCondition)
    $details = $controls | ForEach-Object { "$($_.Current.ClassName)=$($_.Current.AutomationId)" } | Select-Object -Unique
    throw "No filename / OK pair found. Classes and identifiers $details"
  }
  throw 'No matching common file dialog in the QA process'
} catch {
  if ($dialog) { [void][QaFileWindow]::PostMessage($dialog.Current.NativeWindowHandle,0x0010,0,0) }
  throw
}
