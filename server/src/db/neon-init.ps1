# One-time secure Neon database initialization
# Handles masked terminal paste (including VS Code/xterm bracketed paste, quotes, and `psql '...'` snippets)
# without ever printing, logging, or writing secrets to plaintext files.

$secure = Read-Host "Paste fresh NEON_DATABASE_URL (input hidden)" -AsSecureString
$raw = [Net.NetworkCredential]::new('', $secure).Password

if ([string]::IsNullOrWhiteSpace($raw)) {
  Write-Host "Empty URL. Aborted without running migrations." -ForegroundColor Yellow
  exit 1
}

$cleaned = $raw
try {
  # Strip ANSI escape / bracketed-paste sequences (\e[200~ ... \e[201~) and control characters
  $cleaned = [regex]::Replace($cleaned, "\x1B\[[0-9;?]*[ -/]*[@-~]", "")
  $cleaned = [regex]::Replace($cleaned, "[\x00-\x1F\x7F]", "").Trim()

  # Extract postgresql:// or postgres:// URI cleanly if user pasted `psql '...'` or `DATABASE_URL=...`
  $m = [regex]::Match($cleaned, "(?i)(?:postgresql|postgres)://[^\s'""<>]+")
  if ($m.Success) {
    $cleaned = $m.Value
  } else {
    $cleaned = $cleaned.Trim("'").Trim('"').Trim()
  }

  $uri = $null
  $parsedOk = [Uri]::TryCreate($cleaned, [UriKind]::Absolute, [ref]$uri)
  if (-not $parsedOk -or $null -eq $uri) {
    throw "Invalid PostgreSQL URL format. Paste a postgresql://... connection URI."
  }

  $scheme = $uri.Scheme.ToLowerInvariant()
  if ($scheme -ne "postgresql" -and $scheme -ne "postgres") {
    throw "Invalid PostgreSQL URL scheme ('$scheme'). Expected postgresql:// or postgres://."
  }

  if ([string]::IsNullOrWhiteSpace($uri.Host) -or $uri.Host -eq "base") {
    throw "Missing or invalid database host."
  }

  $env:DATABASE_URL = $cleaned
  $env:DATABASE_SSL = "true"

  Write-Host ("Connection URI validated cleanly (host: {0}, ssl: true)." -f $uri.Host)
  Write-Host "Starting database initialization..."

  & node "$PSScriptRoot\init.js"
  if ($LASTEXITCODE -ne 0) {
    throw "Database initialization failed."
  }

  Write-Host "Neon database setup and verification completed."
}
catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  exit 1
}
finally {
  Remove-Item Env:DATABASE_URL, Env:DATABASE_SSL -ErrorAction SilentlyContinue
  Remove-Variable secure, raw, cleaned, m, uri -ErrorAction SilentlyContinue
}
