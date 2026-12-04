#Requires -Version 5.1

<#
.SYNOPSIS
    Instala el agente de escritorio del Time Tracker para el usuario actual (no requiere administrador).

.DESCRIPTION
    Busca Python 3.11 o mayor, crea un entorno virtual en %LOCALAPPDATA%\TimeTrackerAgent\venv e
    instala las dependencias de requirements.txt. Después crea los accesos directos:
      - Carpeta Inicio: "Time Tracker - agente" (arranca el agente al entrar a Windows).
      - Menú Inicio > Time Tracker: "Time Tracker - iniciar sesión" y "Time Tracker - agente".
    Luego corre el primer inicio (aviso de privacidad e inicio de sesión), deja el agente corriendo
    en segundo plano y explica cómo cargar la extensión en el navegador.

    Se puede volver a correr cuantas veces haga falta: reutiliza el entorno virtual y sobrescribe
    los accesos directos.

.PARAMETER Python
    Ruta a python.exe (versión 3.11 o mayor). Si no se indica, se usa el lanzador "py -3" o el
    "python" del PATH.

.PARAMETER ApiKey
    apiKey de Firebase (la VITE_FIREBASE_API_KEY de la app web). Se guarda en
    %APPDATA%\TimeTrackerAgent\config.json y tiene prioridad sobre el .env del repositorio.
    No hace falta si existe el .env en la raíz del repositorio.

.PARAMETER ProjectId
    projectId de Firebase (la VITE_FIREBASE_PROJECT_ID de la app web). Se guarda igual que -ApiKey.

.PARAMETER SinConfigurar
    No corre el primer inicio interactivo (aviso de privacidad e inicio de sesión).

.PARAMETER SinIniciar
    No arranca el agente al terminar.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\agent\instalar.ps1

    Instalación normal, desde la raíz del repositorio.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\agent\instalar.ps1 -ApiKey "AIza..." -ProjectId "mi-proyecto"

    Instala y guarda la apiKey y el projectId en config.json (cuando no hay .env en la raíz del repositorio).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\agent\instalar.ps1 -Python "C:\Python312\python.exe" -SinConfigurar -SinIniciar

    Usa un Python específico y solo instala: no inicia sesión ni arranca el agente.
#>
[CmdletBinding()]
param(
    [string]$Python,
    [string]$ApiKey,
    [string]$ProjectId,
    [switch]$SinConfigurar,
    [switch]$SinIniciar
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# PowerShell 7.3+: los códigos de salida de los comandos nativos se revisan a mano ($LASTEXITCODE).
$PSNativeCommandUseErrorActionPreference = $false

$VersionMinima = [version]'3.11.0'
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

function Assert-CodigoSalida {
    # Se llama justo después de cada comando nativo.
    param([Parameter(Mandatory = $true)][string]$Mensaje)
    if ($LASTEXITCODE -ne 0) {
        throw "$Mensaje (código de salida $LASTEXITCODE)."
    }
}

function Get-InfoPython {
    # Devuelve la ruta real y la versión de un Python, o $null si el comando no es un Python que funcione
    # (por ejemplo, el alias de la Microsoft Store en ...\WindowsApps\ cuando Python no está instalado).
    param(
        [Parameter(Mandatory = $true)][string]$Comando,
        [string[]]$ArgumentosPrevios = @()
    )
    # La ruta se imprime en hexadecimal (UTF-8) para no depender de la codificación de la consola
    # (perfiles de usuario con acentos, como C:\Users\José).
    $codigo = "import sys; print(sys.executable.encode('utf-8').hex()); print('%d.%d.%d' % sys.version_info[:3])"
    # Solo aquí: que lo que el comando escriba en stderr no detenga el script.
    $ErrorActionPreference = 'Continue'
    try {
        $salida = @(& $Comando @ArgumentosPrevios -c $codigo 2>$null)
        $codigoSalida = $LASTEXITCODE
    } catch {
        return $null
    }
    if ($codigoSalida -ne 0) { return $null }

    $lineas = @($salida | ForEach-Object { "$_".Trim() } | Where-Object { $_ -ne '' })
    if ($lineas.Count -lt 2) { return $null }
    $hex = $lineas[$lineas.Count - 2]
    $textoVersion = $lineas[$lineas.Count - 1]
    if ($hex -notmatch '^([0-9a-fA-F]{2})+$' -or $textoVersion -notmatch '^\d+\.\d+\.\d+$') { return $null }

    $bytes = New-Object byte[] ($hex.Length / 2)
    for ($i = 0; $i -lt $bytes.Length; $i++) {
        $bytes[$i] = [Convert]::ToByte($hex.Substring(2 * $i, 2), 16)
    }
    $ruta = [System.Text.Encoding]::UTF8.GetString($bytes)

    [pscustomobject]@{
        Comando           = $Comando
        ArgumentosPrevios = $ArgumentosPrevios
        Ruta              = $ruta
        Version           = [version]$textoVersion
        EsTienda          = ($ruta -like '*\WindowsApps\*')
    }
}

function Find-PythonBase {
    # Prueba "py -3" y luego cada "python" del PATH. Prefiere uno que no sea de la Microsoft Store.
    $intentos = New-Object System.Collections.Generic.List[object]
    $lanzador = Get-Command -Name 'py' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $lanzador) {
        $intentos.Add(@{ Comando = $lanzador.Path; Previos = @('-3') })
    }
    foreach ($comando in @(Get-Command -Name 'python' -CommandType Application -All -ErrorAction SilentlyContinue)) {
        $intentos.Add(@{ Comando = $comando.Path; Previos = @() })
    }

    $vistos = @{}
    $validos = New-Object System.Collections.Generic.List[object]
    $antiguos = New-Object System.Collections.Generic.List[object]
    foreach ($intento in $intentos) {
        $info = Get-InfoPython -Comando $intento.Comando -ArgumentosPrevios $intento.Previos
        if ($null -eq $info) { continue }
        $clave = $info.Ruta.ToLowerInvariant()
        if ($vistos.ContainsKey($clave)) { continue }
        $vistos[$clave] = $true
        if ($info.Version -ge $VersionMinima) { $validos.Add($info) } else { $antiguos.Add($info) }
    }

    $elegido = $validos | Where-Object { -not $_.EsTienda } | Select-Object -First 1
    if ($null -eq $elegido) { $elegido = $validos | Select-Object -First 1 }
    if ($null -ne $elegido) { return $elegido }

    $mensaje = 'No se encontró Python 3.11 o mayor.'
    foreach ($viejo in $antiguos) {
        $mensaje += "`n  Hay un Python $($viejo.Version) en $($viejo.Ruta), pero es muy antiguo."
    }
    $mensaje += "`nPara instalarlo:" +
        "`n  1. Descarga Python 3.11 o mayor de https://www.python.org/downloads/windows/" +
        "`n  2. En el instalador marca la casilla 'Add python.exe to PATH' (o deja instalado el lanzador 'py')." +
        "`n  3. Abre una ventana nueva de PowerShell y vuelve a correr este script." +
        "`nSi ya lo tienes instalado, indica la ruta con -Python 'C:\ruta\a\python.exe'."
    throw $mensaje
}

function Read-ArchivoEnv {
    # Igual que el agente: usa el primer .env que exista y devuelve sus valores (clave=valor).
    param([Parameter(Mandatory = $true)][string[]]$Rutas)
    $valores = @{}
    foreach ($ruta in $Rutas) {
        if (-not (Test-Path -LiteralPath $ruta -PathType Leaf)) { continue }
        foreach ($linea in [System.IO.File]::ReadAllLines($ruta, [System.Text.Encoding]::UTF8)) {
            $texto = $linea.Trim()
            if ($texto.StartsWith('#') -or -not $texto.Contains('=')) { continue }
            $partes = $texto.Split([char[]]'=', 2)
            $valores[$partes[0].Trim()] = $partes[1].Trim()
        }
        break
    }
    return $valores
}

function Read-ConfigAgente {
    # Lee config.json; devuelve $null si no existe o está vacío.
    param([Parameter(Mandatory = $true)][string]$Ruta)
    if (-not (Test-Path -LiteralPath $Ruta -PathType Leaf)) { return $null }
    $texto = [System.IO.File]::ReadAllText($Ruta, [System.Text.Encoding]::UTF8)
    if ([string]::IsNullOrWhiteSpace($texto)) { return $null }
    $cfg = $null
    try { $cfg = $texto | ConvertFrom-Json } catch { $cfg = $null }
    if ($cfg -isnot [System.Management.Automation.PSCustomObject]) {
        throw "El archivo $Ruta no es un JSON válido. Corrígelo o bórralo y vuelve a correr el instalador."
    }
    return $cfg
}

function Test-ValorConfig {
    param($Config, [Parameter(Mandatory = $true)][string]$Nombre)
    if ($null -eq $Config) { return $false }
    $propiedad = $Config.PSObject.Properties[$Nombre]
    return ($null -ne $propiedad -and -not [string]::IsNullOrWhiteSpace([string]$propiedad.Value))
}

function New-AccesoDirecto {
    # Crea o sobrescribe un acceso directo (.lnk).
    param(
        [Parameter(Mandatory = $true)][string]$Ruta,
        [Parameter(Mandatory = $true)][string]$Destino,
        [Parameter(Mandatory = $true)][string]$Argumentos,
        [Parameter(Mandatory = $true)][string]$DirTrabajo,
        [Parameter(Mandatory = $true)][string]$Descripcion
    )
    $shell = New-Object -ComObject WScript.Shell
    try {
        $acceso = $shell.CreateShortcut($Ruta)
        $acceso.TargetPath = $Destino
        $acceso.Arguments = $Argumentos
        $acceso.WorkingDirectory = $DirTrabajo
        $acceso.Description = $Descripcion
        $acceso.Save()
    } finally {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
    Write-Ok "Acceso directo: $Ruta"
}

function Stop-AgenteEnMarcha {
    # Detiene las instancias del agente (pip no puede reemplazar archivos que el agente tiene abiertos).
    # Devuelve $true si había alguna corriendo.
    $procesos = @()
    try {
        $procesos = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe'" |
            Where-Object { $null -ne $_.CommandLine -and $_.CommandLine -like '*agente_firestore.py*' })
    } catch {
        Write-Aviso "No se pudo revisar si el agente está corriendo ($($_.Exception.Message))."
        return $false
    }
    foreach ($proceso in $procesos) {
        try {
            Stop-Process -Id $proceso.ProcessId -Force -ErrorAction Stop
        } catch {
            # Puede haber terminado junto con su proceso padre (el python del entorno virtual).
            if ($null -ne (Get-Process -Id $proceso.ProcessId -ErrorAction SilentlyContinue)) {
                Write-Aviso "No se pudo detener $($proceso.Name) (PID $($proceso.ProcessId)): $($_.Exception.Message)"
            }
        }
    }
    if ($procesos.Count -gt 0) { Start-Sleep -Seconds 1 }
    return ($procesos.Count -gt 0)
}

# ------------------------------------------------------------------ instalación

$script:HayAvisos = $false

try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        throw 'Este instalador solo funciona en Windows.'
    }
    if ([string]::IsNullOrEmpty($PSScriptRoot)) {
        throw 'Corre este script como archivo, por ejemplo: powershell -ExecutionPolicy Bypass -File .\agent\instalar.ps1'
    }

    $DirAgente     = $PSScriptRoot
    $Agente        = Join-Path $DirAgente 'agente_firestore.py'
    $Requisitos    = Join-Path $DirAgente 'requirements.txt'
    $DirExtension  = Join-Path $DirAgente 'extension'
    $DirRepo       = Split-Path -Parent $DirAgente
    $DirLocal      = Join-Path $env:LOCALAPPDATA 'TimeTrackerAgent'
    $DirVenv       = Join-Path $DirLocal 'venv'
    $VenvPython    = Join-Path $DirVenv 'Scripts\python.exe'
    $VenvPythonw   = Join-Path $DirVenv 'Scripts\pythonw.exe'
    $DirConfig     = Join-Path $env:APPDATA 'TimeTrackerAgent'
    $ArchivoConfig = Join-Path $DirConfig 'config.json'

    foreach ($necesario in @($Agente, $Requisitos)) {
        if (-not (Test-Path -LiteralPath $necesario -PathType Leaf)) {
            throw "No se encontró $necesario. Corre el script desde la carpeta agent del repositorio."
        }
    }

    Write-Host 'Instalador del agente del Time Tracker' -ForegroundColor White

    # -------------------------------------------------------------- 1. Python
    Write-Paso '[1/6] Buscando Python 3.11 o mayor'
    if (-not [string]::IsNullOrWhiteSpace($Python)) {
        $rutaPython = $Python.Trim().Trim('"')
        if (Test-Path -LiteralPath $rutaPython -PathType Container) {
            $rutaPython = Join-Path $rutaPython 'python.exe'
        }
        if (-not (Test-Path -LiteralPath $rutaPython -PathType Leaf)) {
            throw "No existe el archivo indicado en -Python: $rutaPython"
        }
        $rutaPython = (Resolve-Path -LiteralPath $rutaPython).ProviderPath
        $base = Get-InfoPython -Comando $rutaPython
        if ($null -eq $base) {
            throw "No se pudo ejecutar el Python indicado en -Python ($rutaPython)."
        }
        if ($base.Version -lt $VersionMinima) {
            throw "El Python indicado en -Python es la versión $($base.Version); se necesita 3.11 o mayor."
        }
    } else {
        $base = Find-PythonBase
    }
    Write-Ok "Python $($base.Version): $($base.Ruta)"
    if ($base.EsTienda) {
        Write-Aviso ('Es el Python de la Microsoft Store; puede guardar archivos en carpetas virtualizadas. ' +
            'Si el agente no conserva su sesión, instala Python desde python.org y vuelve a correr este script.')
    }

    # -------------------------------------------------------------- 2. Entorno virtual y dependencias
    Write-Paso '[2/6] Preparando el entorno de Python'
    $venvListo = $false
    if (Test-Path -LiteralPath $VenvPython -PathType Leaf) {
        $infoVenv = Get-InfoPython -Comando $VenvPython
        if ($null -ne $infoVenv -and $infoVenv.Version -ge $VersionMinima) {
            $venvListo = $true
            Write-Info "Se reutiliza el entorno existente (Python $($infoVenv.Version)): $DirVenv"
        } else {
            Write-Info 'El entorno existente no funciona; se va a crear de nuevo.'
        }
    }
    if (-not $venvListo) {
        Write-Info "Creando el entorno en $DirVenv"
        if (Test-Path -LiteralPath $base.Ruta -PathType Leaf) {
            $exeBase = $base.Ruta
            $argsVenv = @()
        } else {
            $exeBase = $base.Comando
            $argsVenv = @($base.ArgumentosPrevios)
        }
        $argsVenv += @('-m', 'venv')
        if (Test-Path -LiteralPath $DirVenv) { $argsVenv += '--clear' }
        $argsVenv += $DirVenv
        & $exeBase @argsVenv
        Assert-CodigoSalida "No se pudo crear el entorno de Python en $DirVenv"
        if (-not (Test-Path -LiteralPath $VenvPython -PathType Leaf)) {
            throw "Se creó el entorno pero no aparece $VenvPython. Instala Python desde python.org y vuelve a intentar."
        }
    }
    if (-not (Test-Path -LiteralPath $VenvPythonw -PathType Leaf)) {
        throw "No se encontró $VenvPythonw en el entorno de Python."
    }

    if (Stop-AgenteEnMarcha) {
        Write-Info ('Se detuvo el agente que estaba corriendo para actualizarlo' +
            $(if ($SinIniciar) { ' (con -SinIniciar no se vuelve a arrancar).' } else { '; se vuelve a arrancar al final.' }))
    }
    Write-Info 'Instalando dependencias (la primera vez puede tardar un par de minutos)...'
    & $VenvPython -m pip install --disable-pip-version-check -r $Requisitos
    Assert-CodigoSalida ('No se pudieron instalar las dependencias. Revisa tu conexión a internet; ' +
        'si el agente está corriendo, ciérralo y vuelve a intentar')

    & $VenvPython -c 'import win32gui, win32process, win32crypt, psutil, requests'
    Assert-CodigoSalida 'Las dependencias se instalaron pero no se pueden cargar (win32gui, win32process, win32crypt, psutil, requests)'
    Write-Ok 'Dependencias instaladas y verificadas.'

    # -------------------------------------------------------------- 3. Configuración de Firebase
    Write-Paso '[3/6] Revisando la configuración de Firebase'
    $hayApiKey = -not [string]::IsNullOrWhiteSpace($ApiKey)
    $hayProjectId = -not [string]::IsNullOrWhiteSpace($ProjectId)
    if ($hayApiKey -or $hayProjectId) {
        [void][System.IO.Directory]::CreateDirectory($DirConfig)
        $config = Read-ConfigAgente -Ruta $ArchivoConfig
        if ($null -eq $config) { $config = New-Object -TypeName PSObject }
        if ($hayApiKey) { $config | Add-Member -NotePropertyName 'apiKey' -NotePropertyValue $ApiKey.Trim() -Force }
        if ($hayProjectId) { $config | Add-Member -NotePropertyName 'projectId' -NotePropertyValue $ProjectId.Trim() -Force }
        $json = $config | ConvertTo-Json -Depth 20
        # UTF-8 sin BOM (Set-Content y Out-File de PowerShell 5.1 escriben BOM o ANSI).
        [System.IO.File]::WriteAllText($ArchivoConfig, $json, (New-Object System.Text.UTF8Encoding($false)))
        Write-Ok "Guardado en $ArchivoConfig"
    }

    $config = $null
    try {
        $config = Read-ConfigAgente -Ruta $ArchivoConfig
    } catch {
        Write-Aviso $_.Exception.Message
    }
    $valoresEnv = Read-ArchivoEnv -Rutas @((Join-Path $DirRepo '.env'), (Join-Path $DirAgente '.env'))
    $faltan = @()
    if (-not ((Test-ValorConfig -Config $config -Nombre 'apiKey') -or $valoresEnv['VITE_FIREBASE_API_KEY'])) {
        $faltan += 'apiKey'
    }
    if (-not ((Test-ValorConfig -Config $config -Nombre 'projectId') -or $valoresEnv['VITE_FIREBASE_PROJECT_ID'])) {
        $faltan += 'projectId'
    }
    $clavesListas = ($faltan.Count -eq 0)
    if ($clavesListas) {
        Write-Ok 'La apiKey y el projectId de Firebase están configurados.'
    } else {
        Write-Aviso ("Falta $($faltan -join ' y ') de Firebase: no está en el .env de la raíz del repositorio " +
            "ni en $ArchivoConfig. Vuelve a correr este script con -ApiKey y -ProjectId " +
            '(los valores VITE_FIREBASE_API_KEY y VITE_FIREBASE_PROJECT_ID de la app web).')
    }

    # -------------------------------------------------------------- 4. Accesos directos
    Write-Paso '[4/6] Creando accesos directos'
    $dirInicio = [Environment]::GetFolderPath('Startup')
    $dirProgramas = [Environment]::GetFolderPath('Programs')
    if ([string]::IsNullOrEmpty($dirInicio) -or [string]::IsNullOrEmpty($dirProgramas)) {
        throw 'No se pudo obtener la carpeta Inicio o el menú Inicio de tu usuario.'
    }
    $dirMenu = Join-Path $dirProgramas 'Time Tracker'
    [void][System.IO.Directory]::CreateDirectory($dirInicio)
    [void][System.IO.Directory]::CreateDirectory($dirMenu)

    $argsAgente = '"{0}"' -f $Agente
    # --pausar: la consola del acceso directo espera Enter para que se alcance a leer el resultado.
    $argsSesion = '"{0}" --configurar --pausar' -f $Agente
    $descAgente = 'Agente de captura del Time Tracker (corre en segundo plano)'
    $descSesion = 'Aviso de privacidad e inicio de sesión del agente del Time Tracker'

    New-AccesoDirecto -Ruta (Join-Path $dirInicio $NombreAccesoAgente) -Destino $VenvPythonw `
        -Argumentos $argsAgente -DirTrabajo $DirAgente -Descripcion $descAgente
    New-AccesoDirecto -Ruta (Join-Path $dirMenu $NombreAccesoAgente) -Destino $VenvPythonw `
        -Argumentos $argsAgente -DirTrabajo $DirAgente -Descripcion $descAgente
    New-AccesoDirecto -Ruta (Join-Path $dirMenu $NombreAccesoSesion) -Destino $VenvPython `
        -Argumentos $argsSesion -DirTrabajo $DirAgente -Descripcion $descSesion

    # -------------------------------------------------------------- 5. Primer inicio (interactivo)
    Write-Paso '[5/6] Aviso de privacidad e inicio de sesión'
    $sesionLista = $true
    if ($SinConfigurar) {
        Write-Info 'Se omitió (-SinConfigurar).'
    } elseif (-not $clavesListas) {
        $sesionLista = $false
        Write-Aviso 'Se omitió porque falta la configuración de Firebase (ver el paso 3).'
    } else {
        Write-Info 'Lee el aviso y, si te lo pide, escribe el correo y la contraseña de tu cuenta del Time Tracker.'
        Write-Host ''
        Push-Location -LiteralPath $DirAgente
        try {
            & $VenvPython $Agente --configurar
            $codigoConfigurar = $LASTEXITCODE
        } finally {
            Pop-Location
        }
        Write-Host ''
        if ($codigoConfigurar -eq 0) {
            Write-Ok 'Sesión lista.'
        } else {
            $sesionLista = $false
            Write-Aviso ("No se completó el inicio de sesión (código de salida $codigoConfigurar). " +
                'Cuando quieras, abre el menú Inicio > Time Tracker > "Time Tracker - iniciar sesión".')
        }
    }

    # -------------------------------------------------------------- 6. Arranque del agente
    Write-Paso '[6/6] Arrancando el agente'
    if ($SinIniciar) {
        Write-Info ('Se omitió (-SinIniciar). Arrancará solo la próxima vez que entres a Windows, ' +
            'o ábrelo desde el menú Inicio > Time Tracker > "Time Tracker - agente".')
    } elseif (-not $clavesListas) {
        Write-Aviso 'No se arrancó porque falta la configuración de Firebase (ver el paso 3).'
    } elseif (-not $sesionLista) {
        Write-Aviso ('No se arrancó porque el inicio de sesión no quedó listo. Después de iniciar sesión, ' +
            'ábrelo desde el menú Inicio > Time Tracker > "Time Tracker - agente".')
    } else {
        Start-Process -FilePath $VenvPythonw -ArgumentList $argsAgente -WorkingDirectory $DirAgente
        Write-Ok 'El agente está corriendo en segundo plano (busca su ícono en la bandeja del sistema).'
        if ($SinConfigurar) {
            Write-Info 'Si aún no has iniciado sesión, usa el menú Inicio > Time Tracker > "Time Tracker - iniciar sesión".'
        }
    }

    # -------------------------------------------------------------- Extensión y resumen
    Write-Host ''
    Write-Host 'Falta un paso: la extensión del navegador (Brave)' -ForegroundColor Cyan
    Write-Host '    1. Abre brave://extensions en la barra de direcciones.'
    Write-Host '    2. Activa "Modo de desarrollador" (arriba a la derecha).'
    Write-Host '    3. Haz clic en "Cargar descomprimida" y elige esta carpeta:'
    Write-Host "         $DirExtension" -ForegroundColor White
    Write-Host '    4. En "Detalles" de la extensión, activa el permiso para incógnito (en Brave, el de ventanas'
    Write-Host '       privadas): así el agente reconoce esas ventanas y no las registra.'
    Write-Host '    En Chrome o Edge es igual, con chrome://extensions o edge://extensions.'
    if (-not (Test-Path -LiteralPath $DirExtension -PathType Container)) {
        Write-Aviso "No se encontró la carpeta de la extensión: $DirExtension"
    }
    try {
        Set-Clipboard -Value $DirExtension -ErrorAction Stop
        Write-Host '    La ruta ya está copiada en el portapapeles: pégala con Ctrl+V al elegir la carpeta.'
    } catch {
        Write-Host '    (No se pudo copiar la ruta al portapapeles; cópiala de arriba.)'
    }

    Write-Host ''
    Write-Host 'Para tener en cuenta' -ForegroundColor Cyan
    Write-Host "    Bitácora:        $(Join-Path $DirConfig 'agente.log')"
    Write-Host ("    Pausa privada:   desde el ícono de la bandeja, o crea el archivo " +
        "$(Join-Path $DirConfig 'PAUSA') (bórralo para reanudar).")
    Write-Host '    Sesión vencida:  menú Inicio > Time Tracker > "Time Tracker - iniciar sesión".'
    Write-Host ("    Desinstalar:     powershell -ExecutionPolicy Bypass -File " +
        "`"$(Join-Path $DirAgente 'desinstalar.ps1')`"")
    Write-Host ''
    if ($script:HayAvisos) {
        Write-Host 'Instalación terminada, con avisos (revisa los mensajes en amarillo).' -ForegroundColor Yellow
    } else {
        Write-Host 'Instalación terminada.' -ForegroundColor Green
    }
} catch {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'La instalación no se completó. Corrige lo anterior y vuelve a correr el script.' -ForegroundColor Red
    exit 1
}
