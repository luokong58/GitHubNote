param(
  [Parameter(Mandatory)][string]$Exe,
  [Parameter(Mandatory)][ValidatePattern('^qa-[0-9a-f]{12}$')][string]$ProfileName,
  [ValidateSet('mock','live','offline')][string]$Mode = 'mock'
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$profileDir = Join-Path $env:LOCALAPPDATA "com.githubnote.app\profiles\library-$ProfileName"
$db = Join-Path $profileDir 'githubnote.db'
if (($Mode -eq 'offline') -ne (Test-Path -LiteralPath $db)) { throw 'Use a fresh QA profile for the initial run and the same one for offline restart.' }
$result = Join-Path $root "artifacts\checks\$ProfileName"
New-Item -ItemType Directory -Force -Path $result | Out-Null
$socket = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$socket.Start()
$port = $socket.LocalEndpoint.Port
$socket.Stop()
$previousArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$previousData = $env:WEBVIEW2_USER_DATA_FOLDER
try {
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $result 'webview'
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port --remote-debugging-address=127.0.0.1 --disable-background-networking"
  if ($Mode -ne 'live') {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS += ' --no-proxy-server --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"'
  }
  $process = Start-Process -FilePath (Resolve-Path -LiteralPath $Exe).Path -ArgumentList "--profile=$ProfileName" -PassThru -WindowStyle Hidden
  node (Join-Path $PSScriptRoot 'native-smoke.mjs') $port $Mode $result $db $process.Id (Join-Path $PSHOME 'pwsh.exe')
  if ($LASTEXITCODE -ne 0) { throw "WebView2 $Mode check failed" }
} finally {
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArgs
  $env:WEBVIEW2_USER_DATA_FOLDER = $previousData
  if ($process -and !$process.HasExited) {
    $process.Refresh()
    if (!$process.CloseMainWindow() -or !$process.WaitForExit(15000)) { throw 'Normal close failed' }
    if ($process.ExitCode -ne 0) { throw "Unexpected exit code $($process.ExitCode)" }
    Write-Output "PASS $Mode normal window close, exit code 0"
  } else { throw 'Desktop exited unexpectedly' }
}
