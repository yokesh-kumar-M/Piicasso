$ErrorActionPreference='Stop'
Push-Location "$PSScriptRoot/.."
try {
 $dir="$PWD/.toolchain/ops"
 $prom="$dir/tools/prometheus-3.5.0.windows-amd64/prometheus.exe"
 $probe="$dir/tools/blackbox_exporter-0.27.0.windows-amd64/blackbox_exporter.exe"
 if(!(Test-Path $prom) -or !(Test-Path $probe)){throw 'Missing local monitoring binaries. See ops/README.md.'}
 if(Get-NetTCPConnection -State Listen -LocalPort 19090,19115 -ErrorAction SilentlyContinue){throw 'Monitoring port already in use'}
 Start-Process $probe -ArgumentList '--web.listen-address=127.0.0.1:19115 --config.file=ops/monitor/local-probes.yml' -WindowStyle Hidden -RedirectStandardError "$dir/probe.log"
 Start-Process $prom -ArgumentList '--web.listen-address=127.0.0.1:19090 --config.file=ops/monitor/local.yml --storage.tsdb.path=.toolchain/ops/local-data --storage.tsdb.retention.time=24h --storage.tsdb.retention.size=256MB' -WindowStyle Hidden -RedirectStandardError "$dir/prom.log"
} finally {Pop-Location}
