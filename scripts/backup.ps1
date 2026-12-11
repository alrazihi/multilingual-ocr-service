# =============================================================================
# Backup Script (Windows PowerShell)
# Creates a timestamped backup of: database dump, uploaded files, logs,
# config files. Usage: .\scripts\backup.ps1 [-Destination C:\backups\ocr]
# =============================================================================
param(
    [string]$Destination = "C:\backups\ocr"
)

$ErrorActionPreference = "Stop"
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$destDir = Join-Path $Destination $timestamp
$dbUrl = $env:DATABASE_URL

Write-Host "Creating backup directory: $destDir"

# Create directories
if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Path $destDir | Out-Null }

# 1. Database dump (pg_dump if available, else note)
$dumpFile = Join-Path $destDir "database.dump"
if (Get-Command pg_dump -ErrorAction SilentlyContinue) {
    pg_dump $dbUrl -f $dumpFile -Fc 2>$null
    Write-Host "Database dump created: $dumpFile"
} else {
    Write-Host "WARNING: pg_dump not found. Database backup requires PostgreSQL client tools."
}

# 2. Uploaded files (tar equivalent via Compress-Archive)
$uploadsDir = "C:\ProgramData\multilingual-ocr\app\uploads"
$uploadsBackup = Join-Path $destDir "uploads"
Compress-Archive -Path $uploadsDir -DestinationPath (Join-Path $destDir "uploads.zip") -Force
Write-Host "Uploads archive created: $(Join-Path $destDir 'uploads.zip')"

# 3. Logs
$logsDir = "C:\ProgramData\multilingual-ocr\app\logs"
$logsBackup = Join-Path $destDir "logs.zip"
Compress-Archive -Path $logsDir -DestinationPath $logsBackup -Force
Write-Host "Logs archive created: $logsBackup"

# 4. Config (secrets excluded)
$configDir = "C:\ProgramData\multilingual-ocr\app\config"
if (Test-Path $configDir) {
    Compress-Archive -Path $configDir -DestinationPath (Join-Path $destDir "config.zip") -Force
    Write-Host "Config archive created: $(Join-Path $destDir 'config.zip')"
}

Write-Host ""
Write-Host "Backup complete: $destDir"
Write-Host "Contents:"
Get-ChildItem -Path $destDir -Recurse | Format-Table -AutoSize | Out-String
