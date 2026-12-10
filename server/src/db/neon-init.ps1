# Interactive masked input helper for one-time Neon DB initialization.
# Reads NEON_DATABASE_URL without echoing, stores nothing in plaintext files,
# sets DATABASE_SSL=true in memory only, runs db:init once, and clears env vars.

$secure = Read-Host "Paste fresh NEON_DATABASE_URL (input hidden)" -AsSecureString
$raw = [Net.NetworkCredential]::new('', $secure).Password

if ([string]::IsNullOrWhiteSpace($raw)) {
  Write-Error "No connection string entered. Aborted without running migrations."
  exit 1
}

try {
  $env:DATABASE_URL = $raw
  $env:DATABASE_SSL = 'true'
  & node "$PSScriptRoot\init.js"
  exit $LASTEXITCODE
} finally {
  Remove-Item Env:DATABASE_URL, Env:DATABASE_SSL -ErrorAction SilentlyContinue
  Remove-Variable secure, raw -ErrorAction SilentlyContinue
}
