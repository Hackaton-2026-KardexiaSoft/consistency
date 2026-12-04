#Requires -Version 5.1

<#
.SYNOPSIS
    Desinstala el agente de escritorio del Time Tracker del usuario actual (no requiere administrador).

.DESCRIPTION
    Detiene el agente si está corriendo, borra los accesos directos (carpeta Inicio y menú
    Inicio > Time Tracker) y el entorno de Python en %LOCALAPPDATA%\TimeTrackerAgent.

    Por omisión conserva tus datos en %APPDATA%\TimeTrackerAgent (configuración, sesión, cola de
    eventos pendientes y bitácora), para que al reinstalar el agente siga donde se quedó.
    Con -BorrarDatos también los borra.

    Se puede correr varias veces: si algo ya no existe, simplemente lo salta.

.PARAMETER BorrarDatos
    También borra %APPDATA%\TimeTrackerAgent (configuración, sesión, cola cifrada y bitácora).
    Los eventos que sigan en la cola sin enviar se pierden.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\agent\desinstalar.ps1

    Desinstala el agente y conserva la configuración, la sesión y la cola de eventos.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\agent\desinstalar.ps1 -BorrarDatos

    Desinstala el agente y borra también todos sus datos locales.
#>
[CmdletBinding()]
param(
    [switch]$BorrarDatos
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$NombreAccesoAgente = 'Time Tracker - agente.lnk'
$NombreAccesoSesion = 'Time Tracker - iniciar sesión.lnk'

# ------------------------------------------------------------------ utilidades

function Write-Paso {
    param([Parameter(Mandatory = $true)][string]$Texto)
    Write-Host ''
    Write-Host "==> $Texto" -ForegroundColor Cyan
}

function Write-Info {
    param([Parameter(Mandatory = $true)][string]$Texto)
    Write-Host "    $Texto"
}

function Write-Ok {
    param([Parameter(Mandatory = $true)][string]$Texto)
    Write-Host "    $Texto" -ForegroundColor Green
}

function Write-Aviso {
    param([Parameter(Mandatory = $true)][string]$Texto)
    $script:HayAvisos = $true
    Write-Host "    AVISO: $Texto" -ForegroundColor Yellow
}

function Remove-Elemento {
    # Borra un archivo o una carpeta (con todo su contenido) si existe. Reintenta por si algún
    # archivo sigue en uso unos instantes después de detener el agente.
    param(
        [Parameter(Mandatory = $true)][string]$Ruta,
        [Parameter(Mandatory = $true)][string]$Descripcion
    )
    if (-not (Test-Path -LiteralPath $Ruta)) {
        Write-Info "$Descripcion no existe; nada que borrar."
        return
    }
    $intentos = 3
    for ($intento = 1; $intento -le $intentos; $intento++) {
        try {
            Remove-Item -LiteralPath $Ruta -Recurse -Force -ErrorAction Stop
            Write-Ok "Borrado: $Ruta"
            return
        } catch {
            if ($intento -lt $intentos) {
                Start-Sleep -Seconds 1
            } else {
                Write-Aviso ("No se pudo borrar $Ruta ($($_.Exception.Message)). " +
                    'Cierra lo que lo esté usando y vuelve a correr este script.')
            }
        }
    }
}

# ------------------------------------------------------------------ desinstalación

$script:HayAvisos = $false

try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        throw 'Este desinstalador solo funciona en Windows.'
    }

    $DirLocal  = Join-Path $env:LOCALAPPDATA 'TimeTrackerAgent'
    $DirConfig = Join-Path $env:APPDATA 'TimeTrackerAgent'

    Write-Host 'Desinstalador del agente del Time Tracker' -ForegroundColor White
    if ($BorrarDatos) {
        Write-Host ''
        Write-Host ("AVISO: con -BorrarDatos también se borran tu configuración, tu sesión, la cola cifrada " +
            "y la bitácora ($DirConfig). Los eventos que sigan en la cola sin enviar se perderán.") -ForegroundColor Yellow
    }

    # -------------------------------------------------------------- 1. Detener el agente
    Write-Paso '[1/4] Deteniendo el agente'
    $procesos = @()
    try {
        $procesos = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe'" |
            Where-Object { $null -ne $_.CommandLine -and $_.CommandLine -like '*agente_firestore.py*' })
    } catch {
        Write-Aviso "No se pudo revisar qué procesos están corriendo ($($_.Exception.Message))."
    }
    if ($procesos.Count -eq 0) {
        Write-Info 'El agente no estaba corriendo.'
    } else {
        foreach ($proceso in $procesos) {
            try {
                Stop-Process -Id $proceso.ProcessId -Force -ErrorAction Stop
                Write-Ok "Detenido: $($proceso.Name) (PID $($proceso.ProcessId))"
            } catch {
                # Puede haber terminado junto con su proceso padre (el python del entorno virtual).
                if ($null -ne (Get-Process -Id $proceso.ProcessId -ErrorAction SilentlyContinue)) {
                    Write-Aviso "No se pudo detener $($proceso.Name) (PID $($proceso.ProcessId)): $($_.Exception.Message)"
                }
            }
        }
        Start-Sleep -Seconds 1
    }

    # -------------------------------------------------------------- 2. Accesos directos
    Write-Paso '[2/4] Borrando accesos directos'
    $dirInicio = [Environment]::GetFolderPath('Startup')
    $dirProgramas = [Environment]::GetFolderPath('Programs')
    if (-not [string]::IsNullOrEmpty($dirInicio)) {
        Remove-Elemento -Ruta (Join-Path $dirInicio $NombreAccesoAgente) -Descripcion 'El acceso directo de la carpeta Inicio'
    }
    if (-not [string]::IsNullOrEmpty($dirProgramas)) {
        $dirMenu = Join-Path $dirProgramas 'Time Tracker'
        if (Test-Path -LiteralPath $dirMenu -PathType Container) {
            Remove-Elemento -Ruta (Join-Path $dirMenu $NombreAccesoAgente) -Descripcion "El acceso directo `"$NombreAccesoAgente`""
            Remove-Elemento -Ruta (Join-Path $dirMenu $NombreAccesoSesion) -Descripcion "El acceso directo `"$NombreAccesoSesion`""
            if (@(Get-ChildItem -LiteralPath $dirMenu -Force -ErrorAction SilentlyContinue).Count -eq 0) {
                Remove-Elemento -Ruta $dirMenu -Descripcion 'La carpeta Time Tracker del menú Inicio'
            } else {
                Write-Info "La carpeta $dirMenu tiene otros archivos; se conserva."
            }
        } else {
            Write-Info 'La carpeta Time Tracker del menú Inicio no existe; nada que borrar.'
        }
    }

    # -------------------------------------------------------------- 3. Entorno de Python
    Write-Paso '[3/4] Borrando el entorno de Python'
    Remove-Elemento -Ruta $DirLocal -Descripcion "La carpeta $DirLocal"

    # -------------------------------------------------------------- 4. Datos del agente
    Write-Paso '[4/4] Datos del agente'
    if ($BorrarDatos) {
        Remove-Elemento -Ruta $DirConfig -Descripcion "La carpeta $DirConfig"
    } elseif (Test-Path -LiteralPath $DirConfig) {
        Write-Info "Se conservan tus datos en $DirConfig"
        Write-Info '(configuración, sesión, cola de eventos pendientes y bitácora). Si reinstalas, el agente'
        Write-Info 'sigue con la misma sesión y envía lo pendiente. Para borrarlos, corre este script con -BorrarDatos.'
    } else {
        Write-Info 'No hay datos del agente que conservar.'
    }

    # -------------------------------------------------------------- Extensión
    Write-Host ''
    Write-Host 'Falta un paso: quita la extensión del navegador' -ForegroundColor Cyan
    Write-Host '    Abre brave://extensions (o chrome://extensions, edge://extensions) y haz clic en "Quitar"'
    Write-Host '    en la extensión que cargaste desde esta carpeta:'
    Write-Host "         $(Join-Path $PSScriptRoot 'extension')" -ForegroundColor White
    Write-Host ''
    if ($script:HayAvisos) {
        Write-Host 'Desinstalación terminada, con avisos (revisa los mensajes en amarillo).' -ForegroundColor Yellow
    } else {
        Write-Host 'Desinstalación terminada.' -ForegroundColor Green
    }
} catch {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'La desinstalación no se completó. Corrige lo anterior y vuelve a correr el script.' -ForegroundColor Red
    exit 1
}
