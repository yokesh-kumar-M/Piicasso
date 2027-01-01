$ErrorActionPreference='Stop'
Push-Location "$PSScriptRoot/.."
try {
 if(Test-Path .toolchain/cargo/bin/cargo.exe){
 $env:CARGO_HOME="$PWD/.toolchain/cargo"
 $env:RUSTUP_HOME="$PWD/.toolchain/rustup"
 $env:Path="$env:CARGO_HOME/bin;$PWD/.toolchain/mingw64/bin;$env:RUSTUP_HOME/toolchains/stable-x86_64-pc-windows-gnu/lib/rustlib/x86_64-pc-windows-gnu/bin/self-contained;$env:Path"
 }
 if(!$env:PIICASSO_DATABASE_URL){. "$PSScriptRoot/local-env.ps1" policy}
 if(!$env:PIICASSO_DATA){$env:PIICASSO_DATA="$PWD/.piicasso"}
 New-Item -ItemType Directory -Force $env:PIICASSO_DATA | Out-Null
 foreach ($name in 'gateway'){
 $file=Join-Path $env:PIICASSO_DATA "$name.key"
 if (!(Test-Path $file)){
 $bytes=New-Object byte[] 32
 $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
 $rng.GetBytes($bytes)
 $rng.Dispose()
 [IO.File]::WriteAllText($file,[BitConverter]::ToString($bytes).Replace('-',''))
 }
 }
 cargo build --locked --manifest-path backend/Cargo.toml
 if($LASTEXITCODE){throw "Rust build failed"}
 & ./backend/target/debug/piicasso.exe
} finally {Pop-Location}


