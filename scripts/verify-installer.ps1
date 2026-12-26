# Run in PowerShell 7 with a fresh identifier. Only the test installation is uninstalled.
param(
  [Parameter(Mandatory)][ValidatePattern('^qa-[0-9a-f]{12}$')][string]$ProfileName,
  [string]$Baseline,
  [switch]$Live
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -Raw -LiteralPath (Join-Path $root package.json) | ConvertFrom-Json).version
$release = Join-Path $root 'src-tauri\target\x86_64-pc-windows-msvc\release'
$setup = Join-Path $release "bundle\nsis\GitHubNote_${version}_x64-setup.exe"
# Tauri temporarily stamps the bundle type during packaging and then restores
# the standalone binary. Derive the expected installed digest in memory only.
$bytes = [IO.File]::ReadAllBytes((Join-Path $release githubnote.exe))
$offset = [Text.Encoding]::ASCII.GetString($bytes).IndexOf('__TAURI_BUNDLE_TYPE_VAR_UNK', [StringComparison]::Ordinal)
if ($offset -ge 0) {
  [Text.Encoding]::ASCII.GetBytes('__TAURI_BUNDLE_TYPE_VAR_NSS').CopyTo($bytes,$offset)
}
$hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
$install = Join-Path $root "artifacts\checks\$ProfileName\中文 安装路径\GitHubNote"
$app = Join-Path $install 'githubnote.exe'
$remove = Join-Path $install 'uninstall.exe'
$registered = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\GitHubNote'
$vendor = 'HKCU:\Software\GitHubNote Contributors\GitHubNote'
$startup = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$remembered = if (Test-Path -LiteralPath $vendor) { (Get-Item -LiteralPath $vendor).GetValue('') }
$db = Join-Path $env:LOCALAPPDATA "com.githubnote.app\profiles\library-$ProfileName\githubnote.db"
if ((Test-Path -LiteralPath $registered) -or (Get-Process -Name 'githubnote' -ErrorAction SilentlyContinue) -or
    (Get-ItemProperty -LiteralPath $startup -Name GitHubNote -ErrorAction SilentlyContinue) -or
    (Test-Path -LiteralPath $install) -or (Test-Path -LiteralPath $db)) {
  throw 'Requires a fresh test profile, no installed or running GitHubNote, and no existing startup entry.'
}
function Test-GitHubNoteRegistration {
  if (!(Test-Path -LiteralPath $registered)) { return $false }
  $info = Get-ItemProperty -LiteralPath $registered
  return ($info.InstallLocation.Trim('"') -eq $install -and $info.UninstallString.Trim('"') -eq $remove)
}
function Install-GitHubNotePackage([string]$Path, [string]$Expected, [bool]$Upgrade) {
  $flags = if ($Upgrade) { '/S /NS /UPDATE' } else { '/S /NS' }
  $p = Start-Process -FilePath (Resolve-Path -LiteralPath $Path).Path -ArgumentList "$flags /D=$install" -WindowStyle Hidden -PassThru -Wait
  if ($p.ExitCode -ne 0 -or !(Test-GitHubNoteRegistration) -or (Get-ItemProperty -LiteralPath $registered).DisplayVersion -ne $Expected) {
    throw "Setup verification failed for $Expected, exit $($p.ExitCode)"
  }
  if ($Expected -eq $version -and (Get-FileHash -LiteralPath $app).Hash -ne $hash) { throw "Unexpected installed executable $((Get-FileHash -LiteralPath $app).Hash), expected $hash" }
  Write-Output "PASS installed $Expected upgrade=$Upgrade at $install"
}
function Uninstall-GitHubNoteTest {
  if (!(Test-GitHubNoteRegistration) -or (Get-Process -Name githubnote -ErrorAction SilentlyContinue)) { throw 'Will not remove an unrelated or active installation' }
  $p = Start-Process -FilePath $remove -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  if ($p.ExitCode -ne 0 -or (Test-Path -LiteralPath $registered) -or (Test-Path -LiteralPath $app)) { throw 'Uninstall verification failed' }
  Write-Output 'PASS normal uninstall removed registration and binary'
}
try {
  Install-GitHubNotePackage $setup $version $false
  $mode = if ($Live) { 'live' } else { 'mock' }
  & "$PSScriptRoot\native-smoke.ps1" -Exe $app -ProfileName $ProfileName -Mode $mode
  & "$PSScriptRoot\native-smoke.ps1" -Exe $app -ProfileName $ProfileName -Mode offline
  Uninstall-GitHubNoteTest
  if (!(Test-Path -LiteralPath $db)) { throw 'Uninstall removed the QA library' }
  if ($Baseline) {
    Install-GitHubNotePackage $Baseline '0.1.0' $false
    $before = (Get-FileHash -LiteralPath $db).Hash
    Install-GitHubNotePackage $setup $version $true
    if ((Get-FileHash -LiteralPath $db).Hash -ne $before) { throw 'Upgrade modified the QA database' }
  } else {
    Install-GitHubNotePackage $setup $version $false
  }
  & "$PSScriptRoot\native-smoke.ps1" -Exe $app -ProfileName $ProfileName -Mode offline
  Write-Output 'PASS library retained across uninstall and reinstall'
} finally {
  if (Test-GitHubNoteRegistration) { Uninstall-GitHubNoteTest }
  if ($remembered -and (Test-Path -LiteralPath $vendor) -and (Get-Item -LiteralPath $vendor).GetValue('') -eq $install) {
    Set-Item -LiteralPath $vendor -Value $remembered
  }
}
