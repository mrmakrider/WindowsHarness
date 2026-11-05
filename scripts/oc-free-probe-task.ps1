# Wrapper for the "OpencodeFreeProbe" scheduled task.
# Forces the workspace working directory and logs everything so failures are visible.
$ErrorActionPreference = 'Stop'
$root = 'D:\D\Windows Harness'
$log = Join-Path $root 'oc-free-probe.log'

Set-Location -Path $root
$stamp = [DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss')
"[$stamp] task start (cwd=$root)" | Out-File -FilePath $log -Append -Encoding utf8

try {
  & 'C:\nvm4w\nodejs\node.exe' (Join-Path $root 'scripts\oc-free-probe.mjs') *>> $log
  "[$stamp] node exit=$LASTEXITCODE" | Out-File -FilePath $log -Append -Encoding utf8
} catch {
  "[$stamp] EXCEPTION: $_" | Out-File -FilePath $log -Append -Encoding utf8
  exit 1
}
exit $LASTEXITCODE
