param([ValidateSet('gateway','policy')][string]$Service)
$root = (Resolve-Path "$PSScriptRoot/../.piicasso").Path
$env:PIICASSO_DATA=$root
if ($Service -eq "gateway" -and !$env:PIICASSO_ORIGIN) { $env:PIICASSO_ORIGIN="http://127.0.0.1:3000" }
$pass = [IO.File]::ReadAllText("$root/pii_$Service.pass").Trim()
$env:PIICASSO_DATABASE_URL="postgresql://pii_${Service}:${pass}@127.0.0.1:55436/studio?sslmode=disable"
