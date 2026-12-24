# Vigía API — Reglas de Firewall para AMPM74-SRV (ejecutar como Administrador)
# 1) Restringe SQL Server TCP 1574 a 127.0.0.1 y 192.168.1.0/24
# 2) Permite la API HTTPS TCP 8443 en la LAN (192.168.1.0/24)

$ErrorActionPreference = "Stop"

$sqlRuleName = "Vigia - SQL Server 1574 (LAN + Localhost)"
$apiRuleName = "Vigia - API HTTPS 8443 (LAN)"

# Eliminar reglas previas de Vigía si existen
Get-NetFirewallRule -DisplayName $sqlRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName $apiRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule

# Permitir TCP 1574 solo desde localhost y subred LAN
New-NetFirewallRule `
    -DisplayName $sqlRuleName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 1574 `
    -RemoteAddress @("127.0.0.1", "192.168.1.0/24") `
    -Action Allow `
    -Profile Domain,Private | Out-Null

# Bloquear TCP 1574 desde fuera de la LAN (perfil público)
$sqlBlockRuleName = "Vigia - Block SQL Server 1574 (Public)"
Get-NetFirewallRule -DisplayName $sqlBlockRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule `
    -DisplayName $sqlBlockRuleName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 1574 `
    -Action Block `
    -Profile Public | Out-Null

# Permitir HTTPS TCP 8443 para la API en la LAN
New-NetFirewallRule `
    -DisplayName $apiRuleName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 8443 `
    -RemoteAddress @("127.0.0.1", "192.168.1.0/24") `
    -Action Allow `
    -Profile Domain,Private | Out-Null

Write-Host "Reglas de firewall aplicadas correctamente para TCP 1574 y HTTPS 8443." -ForegroundColor Green
