# Create a source-only archive from an allowlist. Run with PowerShell on Windows.
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot/../.."
try {
  $files = @(
    'LICENSE', 'vercel.mjs', 'render.yaml',
    'ops/cloud/README.md','ops/cloud/init.psql','ops/cloud/package.ps1','ops/cloud/deployment.gitignore',
    'chameleon/tests/health.chrome.mjs',
    'backend/Dockerfile.render','backend/Dockerfile.render.dockerignore',
    'backend/package.json','backend/package-lock.json','backend/Cargo.toml','backend/Cargo.lock',
    'backend/database.mjs','backend/factors.mjs','backend/identity.mjs','backend/gateway.mjs',
    'backend/runtime.mjs','backend/render.mjs','backend/grants.sql','backend/schema.sql','backend/openapi.yaml',
    'backend/src/engine.rs','backend/src/main.rs','backend/src/store.rs','backend/src/tests.rs',
    'backend/src/examples.json','backend/src/starter.txt',
    'sdk/index.js','sdk/index.d.ts','sdk/package.json','sdk/policy.js',
    'chameleon/package.json','chameleon/package-lock.json','chameleon/vite.config.js',
    'chameleon/index.html','chameleon/console.html','chameleon/src/entry.ts'
  )
  foreach ($folder in 'chameleon/src/studio','chameleon/public','chameleon/public/media') {
    $files += Get-ChildItem -LiteralPath $folder -File | Where-Object {
      $_.Extension -in '.tsx','.ts','.css','.jpg','.png','.svg','.webp','.mp4'
    } | ForEach-Object { "$folder/$($_.Name)" }
  }
  foreach ($path in $files) {
    if ((Get-Item -LiteralPath $path).LinkType) { throw "Unexpected link at $path" }
  }
  New-Item -ItemType Directory -Force -Path dist | Out-Null
  $zip = 'dist/Piicasso-Vercel-Render.zip'
  tar.exe -a -cf $zip @files
  if ($LASTEXITCODE) { throw 'Packaging failed' }
  $actual = tar.exe -tf $zip
  if ($LASTEXITCODE -or (Compare-Object $files $actual)) { throw 'Unexpected archive contents' }
  Get-Item -LiteralPath $zip | Select-Object FullName,Length
} finally { Pop-Location }
