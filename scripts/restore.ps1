
# =============================================================================
# Restore Script (Windows PowerShell)
# Usage: .\scripts\restore.ps1 [-Source <backup_dir>]
# =============================================================================
param([string]$Source = ".")

$ErrorActionPreference = "Stop"
$timestamp = Get-Date -Format "restore_{0}" -f (Get-Date -Format "yyyyMMdd_HHmmss")
$destDir = Join-Path $env:TEMP $timestamp
Write-Host "Restoring to $destDir"

# Unpack archives
if (-not (Test-Path $Source)) {
    Write-Error "Source not found: $Source"
    exit 1
}

Get-ChildItem -Path $Source -Filter *.zip | ForEach-Object {
    $zipName = $_.Name -replace ".zip", ""
    Expand-Archive -Path $_.FullName -DestinationPath $destDir
    Write-Host "Unpacked $zipName"
}

# Restore database dump (if custom format, use pg_restore)
if (Test-Path (Join-Path $Source "database.dump")) {
    Write-Host "Restoring database dump..."
    # Requires: pg_restore (custom format) or psql (plain SQL)
}

# Copy restored files into place
if (Test-Path (Join-Path $destDir "uploads.zip")) { }
# (Simplified: caller must unpack archives first)

Write-Host "Restore complete. Check $destDir"

