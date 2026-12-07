# Installs or updates the Clock Enhanced widget for EdgeStation.
# Run in PowerShell:  irm https://github.com/ACurry-Git/edgestation-clock-enhanced/releases/latest/download/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$release = 'https://github.com/ACurry-Git/edgestation-clock-enhanced/releases/latest/download'
$widget = Join-Path $env:APPDATA 'com.edgestation.dashboard\widgets\clock-enhanced'

Write-Host 'Downloading Clock Enhanced...'
$zip = Join-Path $env:TEMP 'clock-enhanced-widget.zip'
Invoke-WebRequest "$release/widget.zip" -OutFile $zip
if (Test-Path $widget) { Remove-Item $widget -Recurse -Force }
Expand-Archive $zip -DestinationPath $widget -Force
Remove-Item $zip

Write-Host ''
Write-Host "Installed Clock Enhanced in $widget."
Write-Host 'In EdgeStation: Settings > Widgets > Installed > Rescan, then add Clock Enhanced to a page.'
