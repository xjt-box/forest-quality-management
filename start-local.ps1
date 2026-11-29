$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Test-Path -LiteralPath 'frontend/dist/index.html')) {
    throw 'Build the frontend first: npm.cmd --prefix frontend ci; npm.cmd --prefix frontend run build'
}
$env:HOST = '127.0.0.1'
if (-not $env:PORT) { $env:PORT = '8196' }
if (-not $env:FOREST_QUALITY_PYTHON_BIN -and (Get-Command python -ErrorAction SilentlyContinue)) {
    $env:FOREST_QUALITY_PYTHON_BIN = 'python'
}
Write-Host "Open http://127.0.0.1:$env:PORT/forest-quality/ after the server starts."
& node backend/src/server.mjs
exit $LASTEXITCODE
