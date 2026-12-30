<#
.SYNOPSIS
Menjalankan Smart Greenhouse (Dev MQTT Broker + FastAPI Backend + React PWA + opsional USB Serial Bridge) di Windows.
#>
param(
    [switch]$WithSerialBridge
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot

Write-Host "=== Memulai Smart Greenhouse (Mode Lokal Windows) ===" -ForegroundColor Cyan

# 1. Start Dev MQTT Broker (port 1883)
$brokerProc = Start-Process -FilePath "node" -ArgumentList "`"$Root\broker\dev-broker.js`"" -WorkingDirectory "$Root\broker" -PassThru
Start-Sleep -Seconds 1

# 2. Optional USB Serial Bridge (jika ESP32 dicolok via kabel USB ke laptop)
$bridgeProc = $null
if ($WithSerialBridge) {
    $bridgeProc = Start-Process -FilePath "$Root\.venv\Scripts\python.exe" -ArgumentList "`"$Root\serial-bridge\bridge.py`"" -WorkingDirectory "$Root\serial-bridge" -PassThru
    Write-Host "USB Serial Bridge aktif." -ForegroundColor Green
}

Write-Host ""
Write-Host "Apps Dashboard siap dibuka di: http://localhost:8000" -ForegroundColor Green
Write-Host "Tekan Ctrl+C untuk menghentikan semua layanan." -ForegroundColor Yellow
Write-Host ""

try {
    & "$Root\.venv\Scripts\python.exe" -m uvicorn app.main:app --app-dir "$Root\backend" --host 0.0.0.0 --port 8000
}
finally {
    if ($bridgeProc -and !$bridgeProc.HasExited) { Stop-Process -Id $bridgeProc.Id -Force }
    if ($brokerProc -and !$brokerProc.HasExited) { Stop-Process -Id $brokerProc.Id -Force }
    Write-Host "Semua layanan dihentikan." -ForegroundColor Cyan
}
