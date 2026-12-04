"""
Agente de captura del Time Tracker (ERS v0.3, CU-01).

Basado en el agente de Monitoreo-Contadores: toma la ventana activa con win32,
la URL desde la extensión del navegador (Brave, Chrome o Edge) y el tiempo de
inactividad con GetLastInputInfo. En lugar de mandar cada muestra a un backend
propio, arma eventos (aplicación + título + URL + inicio + fin) y los escribe
directo en Firestore con la sesión del colaborador, igual que la app web.

- RF-CAP-01/02: eventos con app, título, URL, inicio y fin; usuario y equipo.
- RF-CAP-03: la conexión de Escritorio Remoto (mstsc.exe o msrdc.exe) se marca como SERVER.
- RF-CAP-04: cola local en SQLite, cifrada con DPAPI de Windows; reenvío sin
  duplicados (el id del evento es equipo + inicio).
- RF-CAP-05 / RN-08: apps y dominios excluidos nunca salen de la PC.
- PRIV-10: sin las exclusiones leídas solo se registra la aplicación; las ventanas
  privadas o de incógnito no se registran.
- RF-CAP-06: pausa privada desde la bandeja del sistema (si hay pystray) o con
  el archivo PAUSA en la carpeta de configuración.
- RF-CAP-07: la inactividad se envía como evento IDLE; la web pide el motivo.
- RF-CAP-08: registra el equipo; un usuario inactivo no captura nada.
- RF-CAP-09: ruta completa del documento activo en Excel, Word y PowerPoint (COM) o
  del archivo con el que se abrió el programa.
- RF-CAP-10: al volver de la inactividad, un globo en la bandeja recuerda indicar el motivo.
- RNF-11 / HU-34: no captura hasta que el colaborador acepta el aviso.
- RN-01: no toma capturas de pantalla ni registra teclas.

Uso:
    pip install -r requirements.txt
    python agente_firestore.py               # la primera vez muestra el aviso y pide correo y contraseña
    python agente_firestore.py --login       # vuelve a iniciar sesión (por ejemplo, si la sesión expiró)
    python agente_firestore.py --configurar  # aviso y login si hace falta; termina sin capturar
    python agente_firestore.py --logout      # olvida la sesión guardada

El login interactivo solo ocurre al arrancar (o con --login / --configurar). Si la
sesión vence mientras corre, el agente no pide nada: sigue capturando, guarda los
eventos en la cola cifrada y avisa una vez; los envía cuando se vuelve a iniciar sesión.
"""
from __future__ import annotations

import argparse
import base64
import ctypes
import getpass
import json
import math
import os
import platform
import re
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlparse, urlsplit

import psutil
import requests

# pywin32 solo existe en Windows; los imports son opcionales para que la lógica
# (segmentos, exclusiones, cola) se pueda probar en cualquier equipo.
try:
    import win32gui
    import win32process
except ImportError:  # pragma: no cover
    win32gui = win32process = None

try:
    import win32crypt  # parte de pywin32: DPAPI para cifrar la cola local
except ImportError:  # pragma: no cover
    win32crypt = None

try:
    import pythoncom  # parte de pywin32: COM para la ruta del documento activo de Office
    import win32com.client
except ImportError:  # pragma: no cover
    pythoncom = win32com = None

VERSION = "1.0.0"
SAMPLE_SECONDS = 5  # muestreo de la ventana activa
SALTO_MAX_SECONDS = 60  # más de 1 min entre dos muestras = equipo suspendido, hibernado o proceso congelado
FLUSH_SECONDS = 60  # envío de eventos cerrados (CU-01: cada 60 s)
HEARTBEAT_SECONDS = 15  # estado para el monitor en vivo
PARAMS_SECONDS = 600  # relee exclusiones, umbral y si el usuario sigue activo (RF-ADM-05: < 15 min)
DIAS_APARTADOS = 7  # filas apartadas de la cola (otra cuenta, ilegibles, rechazadas): se borran a los 7 días
MAX_ENVIOS_AISLAR = 40  # tope de envíos por vuelta para encontrar las filas que Firestore rechaza
# Límites de las reglas de Firestore, en unidades UTF-16 como las cuentan ellas (TT-11).
MAX_APP = 300
MAX_TITULO = 2000
MAX_URL = 2000
MAX_RUTA = 1000  # las reglas no la limitan; se acota igual
MAX_NOMBRE = 200  # devices.userName
PUERTO_EXTENSION = 8765  # la extensión del navegador manda aquí la URL de la pestaña activa
MAX_SEGMENT_SECONDS = 300  # ningún evento dura más de 5 min, de ningún tipo, para que llegue pronto (RNF-02)
MAX_SEGMENT_MS = MAX_SEGMENT_SECONDS * 1000
IDLE_MIN_SECONDS = 60  # umbral mínimo (y de respaldo) de inactividad: 1 min sin teclado ni ratón
# Escritorio Remoto: el cliente clásico (mstsc) y el de la app nueva de Windows (msrdc). En minúsculas.
SERVER_APPS = {"mstsc.exe", "msrdc.exe"}
BROWSERS = {"chrome.exe", "msedge.exe", "brave.exe"}
# Navegadores en los que, sin URL verificable, los dominios excluidos se buscan en el título.
NAVEGADORES = BROWSERS | {"firefox.exe", "opera.exe", "vivaldi.exe"}
# PRIV-10: marcas de las ventanas privadas o de incógnito en el título, sin acentos y en minúsculas.
# Edge: «… - [InPrivate] - Microsoft Edge»; Firefox: «… — Navegación privada de Mozilla Firefox»;
# Chrome y Brave en la pestaña nueva: «Nueva pestaña de incógnito», «Nueva pestaña privada». Una
# página abierta en incógnito en Chrome o Brave no lleva marca: esa la reconoce la extensión.
MARCAS_PRIVADAS = (
    "inprivate", "incognito", "private browsing", "navegacion privada",
    "private tab", "pestana privada", "private window", "ventana privada",
)
# Partes de un dominio que no lo identifican (no se buscan en el título).
ETIQUETAS_GENERICAS = {"www", "com", "net", "org", "gob", "edu", "web", "app", "online", "site", "info", "mail", "login"}
# Sesión bloqueada o sin usuario al frente: se cuenta como inactividad, no como ventana. En minúsculas.
PROCESOS_SIN_USUARIO = {"lockapp.exe", "logonui.exe", "system idle process"}

CONFIG_DIR = Path(os.environ.get("APPDATA", Path.home())) / "TimeTrackerAgent"
if os.environ.get("FIRESTORE_EMULATOR_HOST") or os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
    # Con los emuladores, sesión, cola y config van aparte: nunca se mezclan con las de producción.
    CONFIG_DIR = CONFIG_DIR / "emulador"
CONFIG_FILE = CONFIG_DIR / "config.json"
QUEUE_FILE = CONFIG_DIR / "cola.db"
PAUSE_FILE = CONFIG_DIR / "PAUSA"
LOG_FILE = CONFIG_DIR / "agente.log"
SIN_CONSOLA = False  # corre con pythonw (acceso directo de Inicio): sin consola para mensajes

AVISO = """
================= AVISO DE PRIVACIDAD (resumen) =================
Este agente registra, mientras trabajas, el nombre de la aplicación activa,
el título de la ventana, la dirección del sitio (sin parámetros) y los
periodos de inactividad. NO toma capturas de pantalla ni registra teclas.
Los datos se usan para conciliar tus horas por cliente y calcular el costo
de los servicios. Puedes pausar la captura en cualquier momento (pausa
privada) y los sitios o aplicaciones excluidos nunca se envían. De las
ventanas privadas o de incógnito no se registra el título ni la dirección
(en Chrome y Brave hace falta la extensión del agente).
Tú revisas y confirmas tus horas antes de que tu coordinador las apruebe.
==================================================================
"""


# ---------------------------------------------------------------- configuración
def read_env_file() -> dict:
    """Toma apiKey y projectId del .env de la app web si el agente corre dentro del repo."""
    env = {}
    for candidate in (Path(__file__).resolve().parent.parent / ".env", Path.cwd() / ".env"):
        if candidate.exists():
            for line in candidate.read_text(encoding="utf-8").splitlines():
                if "=" in line and not line.strip().startswith("#"):
                    k, v = line.split("=", 1)
                    env[k.strip()] = v.strip().strip('"').strip("'")
            break
    return env


def _leer_disco() -> dict:
    """config.json crudo; {} si no existe o está a medio escribir."""
    try:
        # utf-8-sig: tolera el BOM que agregan algunos editores y PowerShell 5.1
        data = json.loads(CONFIG_FILE.read_text(encoding="utf-8-sig"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


class DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]  # DWORD y BYTE*


CRYPTPROTECT_UI_FORBIDDEN = 0x1


def _dpapi_ctypes(datos: bytes, proteger: bool) -> bytes:
    """DPAPI directo con la API de Windows (crypt32), para cuando falta pywin32.

    Da el mismo blob que win32crypt (cuenta de Windows, sin entropía): lo que cifra uno lo abre el otro.
    Las DLL se cargan aquí y no al importar, para que el módulo se importe también fuera de Windows.
    """
    from ctypes import wintypes

    # WinDLL propios, como en _kernel32(): los argtypes no cambian los de ctypes.windll que use otro código.
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32")
    blob = ctypes.POINTER(DATA_BLOB)
    # pDataIn, descripción, entropía, reservado, prompt, dwFlags, pDataOut
    crypt32.CryptProtectData.argtypes = [
        blob, wintypes.LPCWSTR, blob, wintypes.LPVOID, wintypes.LPVOID, wintypes.DWORD, blob,
    ]
    crypt32.CryptUnprotectData.argtypes = [
        blob, ctypes.POINTER(wintypes.LPWSTR), blob, wintypes.LPVOID, wintypes.LPVOID, wintypes.DWORD, blob,
    ]
    crypt32.CryptProtectData.restype = crypt32.CryptUnprotectData.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [wintypes.HLOCAL]
    kernel32.LocalFree.restype = wintypes.HLOCAL
    copia = ctypes.create_string_buffer(datos, len(datos))
    entrada = DATA_BLOB(len(datos), ctypes.cast(copia, ctypes.POINTER(ctypes.c_char)))
    salida = DATA_BLOB()
    try:
        if proteger:
            ok = crypt32.CryptProtectData(
                ctypes.byref(entrada), "tt-agent", None, None, None, CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(salida)
            )
        else:  # sin pedir la descripción (NULL): no hay otro búfer que liberar
            ok = crypt32.CryptUnprotectData(
                ctypes.byref(entrada), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(salida)
            )
        if not ok:
            raise ctypes.WinError(ctypes.get_last_error())
        return ctypes.string_at(salida.pbData, salida.cbData)
    finally:
        kernel32.LocalFree(salida.pbData)  # con NULL (si falló) no hace nada


def hay_dpapi() -> bool:
    """¿Se puede cifrar el refreshToken? Con pywin32 o, si falta, directo con la API de Windows."""
    return win32crypt is not None or sys.platform == "win32"


def _proteger(texto: str) -> str:
    datos = texto.encode("utf-8")
    if win32crypt:
        blob = win32crypt.CryptProtectData(datos, "tt-agent", None, None, None, 0)
    else:
        blob = _dpapi_ctypes(datos, True)
    return base64.b64encode(blob).decode("ascii")


def _desproteger(cifrado: str) -> str:
    blob = base64.b64decode(cifrado)
    if win32crypt:
        return win32crypt.CryptUnprotectData(blob, None, None, None, 0)[1].decode("utf-8")
    return _dpapi_ctypes(blob, False).decode("utf-8")


def _desde_disco(data: dict) -> dict:
    """Descifra el refreshToken guardado con DPAPI; acepta configs viejos con el token en texto plano."""
    cifrado = data.pop("refreshTokenDpapi", None)
    if cifrado:
        try:
            data["refreshToken"] = _desproteger(cifrado)
        except Exception:  # noqa: BLE001 - otra cuenta de Windows o se perdió la clave: hay que volver a entrar
            data.pop("refreshToken", None)
    return data


def load_config() -> dict:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    crudo = _leer_disco()
    en_texto_plano = bool(crudo.get("refreshToken")) and hay_dpapi()
    cfg = _desde_disco(crudo)
    if en_texto_plano and cfg.get("refreshToken"):  # sin token si además había uno cifrado que ya no abre
        actualizar_config({"refreshToken": cfg["refreshToken"]})  # config viejo: se cifra el token
    env = read_env_file()
    # Un valor vacío en config.json no tapa al .env.
    cfg["apiKey"] = cfg.get("apiKey") or env.get("VITE_FIREBASE_API_KEY", "")
    cfg["projectId"] = cfg.get("projectId") or env.get("VITE_FIREBASE_PROJECT_ID", "")
    cfg["deviceId"] = cfg.get("deviceId") or f"{socket.gethostname()}-{getpass.getuser()}".lower().replace(" ", "-")
    if os.environ.get("FIRESTORE_EMULATOR_HOST"):
        cfg["projectId"] = os.environ.get("GCLOUD_PROJECT", "demo-contability-test")
        cfg["apiKey"] = cfg["apiKey"] or "emulador"
    if not cfg["apiKey"] or not cfg["projectId"]:
        sys.exit(f"Falta apiKey/projectId. Créalos en {CONFIG_FILE} (ver config.example.json).")
    return cfg


def save_config(cfg: dict) -> None:
    """Guarda config.json. El refreshToken va cifrado con DPAPI (solo esta cuenta de Windows lo abre).

    En Windows nunca queda en texto plano: si no se puede cifrar, no se guarda. Solo sin DPAPI (fuera
    de Windows, en desarrollo) se guarda tal cual.
    """
    datos = dict(cfg)
    token = datos.pop("refreshToken", None)
    datos.pop("refreshTokenDpapi", None)
    if token and hay_dpapi():
        try:
            datos["refreshTokenDpapi"] = _proteger(token)
        except Exception as e:  # noqa: BLE001 - nunca en texto plano: sin token, al arrancar se pide el login
            print(
                f"No se pudo cifrar la sesión con DPAPI ({e}): no se guarda y al volver a arrancar el agente "
                "habrá que iniciar sesión otra vez."
            )
    elif token:
        datos["refreshToken"] = token
    texto = json.dumps(datos, indent=2)
    tmp = CONFIG_FILE.with_name(CONFIG_FILE.name + ".tmp")
    tmp.write_text(texto, encoding="utf-8")
    for _ in range(10):  # reemplazo atómico; en Windows falla si otro proceso lo está leyendo justo ahora
        try:
            os.replace(tmp, CONFIG_FILE)
            return
        except PermissionError:
            time.sleep(0.1)
    CONFIG_FILE.write_text(texto, encoding="utf-8")
    tmp.unlink(missing_ok=True)


def leer_config_guardada() -> dict:
    """config.json tal como está en disco (otro proceso pudo iniciar sesión mientras el agente corre)."""
    return _desde_disco(_leer_disco())


def actualizar_config(cambios: dict) -> None:
    """Guarda solo estos campos sobre lo que haya en disco, sin pisar lo que otro proceso escribió."""
    actual = leer_config_guardada()
    actual.update(cambios)
    save_config(actual)


class Bitacora:
    """Salida de pythonw: cada línea va a agente.log con fecha y hora."""

    def __init__(self, archivo):
        self.archivo = archivo
        self.lock = threading.Lock()
        self.inicio_linea = True

    def write(self, texto: str) -> int:
        with self.lock:
            for parte in texto.splitlines(keepends=True):
                if self.inicio_linea:
                    self.archivo.write(datetime.now().strftime("[%Y-%m-%d %H:%M:%S] "))
                self.archivo.write(parte)
                self.inicio_linea = parte.endswith("\n")
            self.archivo.flush()
        return len(texto)

    def flush(self) -> None:
        self.archivo.flush()


def preparar_salida() -> None:
    """Con pythonw no hay consola: los mensajes van a agente.log y los avisos, además, a un cuadro."""
    global SIN_CONSOLA
    if sys.stdout is not None:
        return
    SIN_CONSOLA = True
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    try:
        if LOG_FILE.stat().st_size > 1_000_000:
            LOG_FILE.replace(LOG_FILE.with_name("agente.log.1"))
    except OSError:
        pass
    sys.stdout = sys.stderr = Bitacora(open(LOG_FILE, "a", encoding="utf-8"))


def cuadro(texto: str) -> None:
    """Cuadro de diálogo de Windows (bloquea al hilo que lo muestra)."""
    try:
        ctypes.windll.user32.MessageBoxW(None, texto, "Time Tracker", 0x30 | 0x40000)  # advertencia, encima
    except Exception:  # noqa: BLE001
        pass


_avisos_abiertos: list[threading.Thread] = []


def avisar(texto: str) -> None:
    """Aviso para el colaborador: en consola se imprime; con pythonw además se muestra un cuadro."""
    print(texto)
    if SIN_CONSOLA:
        hilo = threading.Thread(target=cuadro, args=(texto,), name="aviso", daemon=True)
        hilo.start()
        _avisos_abiertos.append(hilo)


def esperar_avisos() -> None:
    """Espera a que el colaborador cierre los cuadros que siguen en pantalla.

    Con pythonw, un aviso mostrado justo antes de salir («tu usuario está inactivo», «la sesión
    se cerró») desaparecía al instante porque el proceso terminaba y se llevaba al hilo del cuadro.
    """
    while _avisos_abiertos:
        _avisos_abiertos.pop().join()


def salir_con_aviso(texto: str) -> None:
    if SIN_CONSOLA:
        cuadro(texto)
    sys.exit(texto)


def umbral_inactividad(params: dict) -> int:
    """Segundos sin teclado ni ratón para abrir un tramo IDLE (RF-CAP-07).

    Usa idleThresholdMin de trackerSettings/params (en minutos) × 60, con 60 s
    como mínimo; si falta o no es un número válido, 60 s.
    """
    valor = params.get("idleThresholdMin")
    if isinstance(valor, bool):
        return IDLE_MIN_SECONDS
    try:
        segundos = float(valor) * 60
    except (TypeError, ValueError):
        return IDLE_MIN_SECONDS
    if not math.isfinite(segundos):
        return IDLE_MIN_SECONDS
    return max(IDLE_MIN_SECONDS, int(segundos))


def texto_aviso_inactividad(inicio: int, fin: int) -> str:
    minutos = max(1, round((fin - inicio) / 60_000))
    de, a = (datetime.fromtimestamp(x / 1000).strftime("%H:%M") for x in (inicio, fin))
    return (
        f"Estuviste inactivo {minutos} min ({de}–{a}). En la bandeja de conciliación indica el motivo: "
        "no es trabajo, mantener en la actividad anterior o registrar como actividad."
    )


def siguiente_medianoche(ms: int) -> int:
    """Instante (ms) de la siguiente medianoche local después de ms."""
    dia = datetime.fromtimestamp(ms / 1000).date() + timedelta(days=1)
    return int(datetime(dia.year, dia.month, dia.day).timestamp() * 1000)


def trozos(start: int, end: int) -> list[tuple[int, int]]:
    """Divide [start, end] en trozos contiguos de ≤ 5 min que no cruzan la medianoche local.

    Cada trozo empieza exactamente donde terminó el anterior, así la web puede volver a
    unir un periodo IDLE largo (mismo deviceId, end == start del siguiente).
    """
    partes = []
    t = start
    while t < end:
        fin = min(t + MAX_SEGMENT_MS, end, siguiente_medianoche(t))
        partes.append((t, fin))
        t = fin
    return partes


def corte_alineado(start: int, now: int) -> int:
    """Último múltiplo de 5 min desde start que no pasa de now (para cortar en trozos exactos)."""
    return start + (now - start) // MAX_SEGMENT_MS * MAX_SEGMENT_MS


# ---------------------------------------------------------------- Firebase REST
def auth_base() -> str:
    host = os.environ.get("FIREBASE_AUTH_EMULATOR_HOST")
    return f"http://{host}/" if host else "https://"


def firestore_base(project: str) -> str:
    host = os.environ.get("FIRESTORE_EMULATOR_HOST")
    root = f"http://{host}" if host else "https://firestore.googleapis.com"
    return f"{root}/v1/projects/{project}/databases/(default)/documents"


def to_value(v):
    if v is None:
        return {"nullValue": None}
    if isinstance(v, bool):
        return {"booleanValue": v}
    if isinstance(v, int):
        return {"integerValue": str(v)}
    if isinstance(v, float):
        return {"doubleValue": v}
    if isinstance(v, dict):
        return {"mapValue": {"fields": {k: to_value(x) for k, x in v.items()}}}
    if isinstance(v, (list, tuple)):
        return {"arrayValue": {"values": [to_value(x) for x in v]}}
    return {"stringValue": str(v)}


def from_value(v: dict):
    if "stringValue" in v:
        return v["stringValue"]
    if "integerValue" in v:
        return int(v["integerValue"])
    if "doubleValue" in v:
        return float(v["doubleValue"])
    if "booleanValue" in v:
        return v["booleanValue"]
    if "arrayValue" in v:
        return [from_value(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v:
        return {k: from_value(x) for k, x in v["mapValue"].get("fields", {}).items()}
    return None


class SesionVencida(Exception):
    """El refresh token ya no sirve: hay que volver a iniciar sesión (--login)."""


class UsuarioInactivo(Exception):
    """La cuenta está deshabilitada o ya no existe en Auth: no se captura nada (RF-CAP-08)."""


class ErrorFirestore(RuntimeError):
    def __init__(self, status: int, texto: str):
        super().__init__(f"Firestore respondió {status}: {texto}")
        self.status = status


def motivo_error(r) -> str:
    """Código de error de la API REST de Firebase (TOKEN_EXPIRED, USER_DISABLED, ...)."""
    try:
        return str(r.json()["error"]["message"])
    except (ValueError, KeyError, TypeError):
        return f"HTTP {r.status_code}"


class Session:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.id_token = ""
        self.uid = cfg.get("uid", "")
        self.expires = 0.0
        self.lock = threading.Lock()
        # El refresh token falló: no se envía nada ni se pide login dentro del ciclo (los eventos
        # esperan en la cola cifrada) hasta que otro proceso guarde una sesión nueva.
        self.necesita_login = False

    def login(self) -> None:
        """Login por consola. Solo al arrancar (sin sesión, con --login o con --configurar)."""
        print("Inicia sesión con tu cuenta del Time Tracker.")
        email = input("Correo: ").strip()
        password = getpass.getpass("Contraseña: ")
        try:
            r = requests.post(
                f"{auth_base()}identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={self.cfg['apiKey']}",
                json={"email": email, "password": password, "returnSecureToken": True},
                timeout=15,
            )
        except requests.RequestException as e:
            sys.exit(f"Sin conexión: no se pudo iniciar sesión ({e}). Revisa la red e inténtalo otra vez.")
        if r.status_code != 200:
            motivo = motivo_error(r)
            if motivo.startswith("USER_DISABLED"):
                sys.exit("La cuenta está deshabilitada: no se captura nada (RF-CAP-08).")
            sys.exit(f"Correo o contraseña incorrectos ({motivo}): no se captura nada (RF-CAP-08).")
        data = r.json()
        self.cfg.update({"email": email, "uid": data["localId"], "refreshToken": data["refreshToken"]})
        save_config(self.cfg)
        self.uid = data["localId"]
        self.id_token = data["idToken"]
        self.expires = time.time() + int(data.get("expiresIn", 3600)) - 120
        self.necesita_login = False

    def token(self) -> str:
        """idToken vigente. Nunca pide datos por consola: si el refresh token ya no sirve, SesionVencida."""
        with self.lock:
            if self.necesita_login:
                raise SesionVencida("hace falta iniciar sesión")
            if self.id_token and time.time() < self.expires:
                return self.id_token
            if not self.cfg.get("refreshToken"):
                self.necesita_login = True
                raise SesionVencida("no hay sesión guardada")
            r = requests.post(
                f"{auth_base()}securetoken.googleapis.com/v1/token?key={self.cfg['apiKey']}",
                data={"grant_type": "refresh_token", "refresh_token": self.cfg["refreshToken"]},
                timeout=15,
            )
            if r.status_code != 200:
                motivo = motivo_error(r)
                if motivo.startswith(("USER_DISABLED", "USER_NOT_FOUND")):
                    raise UsuarioInactivo(motivo)
                if r.status_code in (400, 401, 403):
                    self.necesita_login = True
                    raise SesionVencida(motivo)
                raise RuntimeError(f"No se pudo renovar la sesión ({motivo}); se reintenta.")
            data = r.json()
            self.id_token = data["id_token"]
            self.uid = data["user_id"]
            self.expires = time.time() + int(data.get("expires_in", 3600)) - 120
            if data.get("refresh_token") and data["refresh_token"] != self.cfg.get("refreshToken"):
                self.cfg["refreshToken"] = data["refresh_token"]
                actualizar_config({"refreshToken": data["refresh_token"]})
            return self.id_token

    def retomar(self) -> str | None:
        """Compara la sesión en memoria con la que otro proceso haya guardado en config.json.

        - "retomada": la misma cuenta inició sesión otra vez; se adopta aquí mismo.
        - "otra_cuenta": hay sesión de otro usuario; el agente la adopta con adoptar() cuando
          cerró lo capturado con la cuenta anterior.
        - "cerrada": se borró la sesión (--logout).
        - None: nada cambió.
        """
        guardada = leer_config_guardada()
        token = guardada.get("refreshToken")
        if not token:
            return "cerrada" if self.cfg.get("refreshToken") else None
        if token == self.cfg.get("refreshToken"):
            return None
        uid = guardada.get("uid") or self.uid
        if self.uid and uid != self.uid:
            return "otra_cuenta"
        self.adoptar(guardada)
        return "retomada"

    def adoptar(self, guardada: dict) -> None:
        with self.lock:
            uid = guardada.get("uid") or self.uid
            self.cfg.update({"refreshToken": guardada["refreshToken"], "uid": uid, "email": guardada.get("email", "")})
            self.uid = uid
            self.id_token = ""
            self.expires = 0.0
            self.necesita_login = False

    def olvidar(self) -> None:
        """--logout con el agente corriendo: no se vuelve a usar el token que se tenía en memoria."""
        with self.lock:
            self.cfg.pop("refreshToken", None)
            self.id_token = ""
            self.expires = 0.0
            self.necesita_login = True

    def headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token()}"}

    def get_doc(self, path: str) -> dict | None:
        r = requests.get(f"{firestore_base(self.cfg['projectId'])}/{path}", headers=self.headers(), timeout=15)
        if r.status_code == 404:
            return None
        if r.status_code == 401:
            self.id_token = ""  # token revocado: se renueva en la siguiente llamada
        if r.status_code >= 300:
            raise ErrorFirestore(r.status_code, r.text[:300])
        return {k: from_value(v) for k, v in r.json().get("fields", {}).items()}

    def commit(
        self, docs: list[tuple[str, dict]], merge_fields: bool = False, hora_servidor: tuple[str, ...] = ()
    ) -> None:
        """Escribe los documentos en un solo commit. Los campos de hora_servidor los llena Firestore con la
        hora de su reloj al recibir la escritura (REQUEST_TIME), no el reloj de Windows."""
        base = firestore_base(self.cfg["projectId"])
        name_root = base.split("/v1/", 1)[1]
        writes = []
        for path, data in docs:
            w = {"update": {"name": f"{name_root}/{path}", "fields": {k: to_value(v) for k, v in data.items()}}}
            if merge_fields:
                w["updateMask"] = {"fieldPaths": list(data.keys())}
            if hora_servidor:
                w["updateTransforms"] = [{"fieldPath": f, "setToServerValue": "REQUEST_TIME"} for f in hora_servidor]
            writes.append(w)
        r = requests.post(f"{base}:commit", json={"writes": writes}, headers=self.headers(), timeout=20)
        if r.status_code == 401:
            self.id_token = ""
        if r.status_code >= 300:
            raise ErrorFirestore(r.status_code, r.text[:300])


def es_transitorio(e: Exception) -> bool:
    """Errores de red o del servidor que vale la pena reintentar (no credenciales ni permisos)."""
    if isinstance(e, ErrorFirestore):
        return e.status >= 500 or e.status in (401, 429)
    return isinstance(e, (requests.RequestException, RuntimeError))


def intentar_al_arrancar(fn, intentos: int = 1, espera: float = 5):
    """(resultado, True), o (None, False) si no hubo conexión con Firebase.

    Al arrancar sin red (al entrar a Windows antes de que conecte el Wi-Fi, o en la oficina de
    un cliente) el agente no espera: captura a la cola cifrada y verifica la sesión, el usuario
    y las exclusiones desde el hilo de sincronización cuando vuelva la red. En consola
    (--configurar, --login) se reintenta un poco y luego se sigue con un aviso.
    """
    for n in range(1, intentos + 1):
        try:
            return fn(), True
        except Exception as e:  # noqa: BLE001
            if not es_transitorio(e):
                raise
            if n < intentos:
                print(f"Sin conexión con Firebase ({str(e)[:150]}); reintento en {espera:.0f} s.")
                time.sleep(espera)
                espera *= 2
            else:
                print(f"Sin conexión con Firebase ({str(e)[:150]}).")
    return None, False


# ---------------------------------------------------------------- cola local cifrada
class Queue:
    # Filas que se apartan para que no detengan el envío de todo lo demás: eventos de otra cuenta, filas
    # que ya no se pueden descifrar y eventos que Firestore rechaza (C3). Se borran a los DIAS_APARTADOS días.
    APARTADAS = ("otra_cuenta", "ilegibles", "rechazados")

    def __init__(self, path: Path | str | None = None):
        self.db = sqlite3.connect(path or QUEUE_FILE, check_same_thread=False)
        self.db.execute("CREATE TABLE IF NOT EXISTS cola (id TEXT PRIMARY KEY, payload BLOB)")
        for tabla in self.APARTADAS:
            self.db.execute(
                f"CREATE TABLE IF NOT EXISTS {tabla} "
                "(id TEXT PRIMARY KEY, payload BLOB, apartado_en INTEGER, motivo TEXT)"
            )
            columnas = {c[1] for c in self.db.execute(f"PRAGMA table_info({tabla})")}
            for columna, tipo in (("apartado_en", "INTEGER"), ("motivo", "TEXT")):
                if columna not in columnas:
                    self.db.execute(f"ALTER TABLE {tabla} ADD COLUMN {columna} {tipo}")  # cola de una versión anterior
        # Respaldo del tramo abierto (una sola fila): si Windows se apaga sin cerrar el agente.
        self.db.execute("CREATE TABLE IF NOT EXISTS abierto (id INTEGER PRIMARY KEY CHECK (id = 1), payload BLOB)")
        self.db.commit()
        self.lock = threading.Lock()

    @staticmethod
    def _seal(data: dict) -> bytes:
        raw = json.dumps(data).encode("utf-8")
        if win32crypt:
            return win32crypt.CryptProtectData(raw, "tt-agent", None, None, None, 0)
        return base64.b64encode(raw)

    @staticmethod
    def _open(blob: bytes) -> dict:
        if win32crypt:
            return json.loads(win32crypt.CryptUnprotectData(blob, None, None, None, 0)[1].decode("utf-8"))
        return json.loads(base64.b64decode(blob))

    def put(self, event_id: str, data: dict) -> None:
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO cola VALUES (?, ?)", (event_id, self._seal(data)))
            self.db.commit()

    def take(self, limit: int = 200) -> list[tuple[str, dict]]:
        with self.lock:
            # Por id ({deviceId}_{inicio en ms}) es orden cronológico: cada lote lleva lo más viejo de la cola.
            rows = self.db.execute("SELECT id, payload FROM cola ORDER BY id LIMIT ?", (limit,)).fetchall()
        eventos, malos = [], []
        for i, p in rows:
            try:
                eventos.append((i, self._open(p)))
            except Exception:  # noqa: BLE001 - p. ej. DPAPI ya no puede descifrar (se restableció la contraseña)
                malos.append(i)
        if malos:
            self._mover(malos, "ilegibles")
        return eventos

    def _mover(self, ids: list[str], tabla: str, origen: str = "cola", motivo: str = "") -> None:
        ahora = int(time.time() * 1000)
        with self.lock:
            for i in ids:
                if tabla == "cola":
                    self.db.execute(f"INSERT OR REPLACE INTO cola (id, payload) SELECT id, payload FROM {origen} WHERE id = ?", (i,))
                else:
                    self.db.execute(
                        f"INSERT OR REPLACE INTO {tabla} (id, payload, apartado_en, motivo) "
                        f"SELECT id, payload, ?, ? FROM {origen} WHERE id = ?",
                        (ahora, motivo, i),
                    )
                self.db.execute(f"DELETE FROM {origen} WHERE id = ?", (i,))
            self.db.commit()

    def apartar(self, ids: list[str]) -> None:
        """Aparta eventos de otra cuenta: se envían si esa cuenta vuelve a iniciar sesión aquí."""
        self._mover(ids, "otra_cuenta")

    def rechazar(self, ids: list[str], motivo: str = "") -> None:
        """Aparta eventos que Firestore rechazó (no cumplen las reglas): ya no detienen a los demás (C3).

        motivo: lo que respondió Firestore, para revisar después por qué no salieron.
        """
        self._mover(ids, "rechazados", motivo=motivo)

    def apartadas(self, tabla: str) -> list[str]:
        with self.lock:
            return [i for (i,) in self.db.execute(f"SELECT id FROM {tabla} ORDER BY id")]

    def contar(self, tabla: str) -> int:
        with self.lock:
            return self.db.execute(f"SELECT COUNT(*) FROM {tabla}").fetchone()[0]

    def descartar_ajenos(self, uid: str) -> int:
        """Tras un cambio de cuenta (C3): borra los eventos de otras cuentas, en la cola, apartados y rechazados."""
        tablas = ("cola", "otra_cuenta", "rechazados")
        with self.lock:
            filas = {t: self.db.execute(f"SELECT id, payload FROM {t}").fetchall() for t in tablas}
        borrar: dict[str, list[str]] = {t: [] for t in tablas}
        for tabla, rows in filas.items():
            for i, p in rows:
                try:
                    ajeno = self._open(p).get("userId") != uid
                except Exception:  # noqa: BLE001 - ilegible: en la cola lo aparta take(); apartado, se borra
                    ajeno = tabla != "cola"
                if ajeno:
                    borrar[tabla].append(i)
        with self.lock:
            for tabla, ids in borrar.items():
                self.db.executemany(f"DELETE FROM {tabla} WHERE id = ?", [(i,) for i in ids])
            self.db.commit()
        return sum(len(ids) for ids in borrar.values())

    def purgar_apartados(self, ahora_ms: int | None = None, dias: float = DIAS_APARTADOS) -> int:
        """Borra lo apartado hace más de `dias` días. Devuelve cuántas filas se borraron."""
        ahora = int(time.time() * 1000) if ahora_ms is None else ahora_ms
        limite = ahora - int(dias * 86_400_000)
        borradas = 0
        with self.lock:
            for tabla in self.APARTADAS:
                # Lo apartado por una versión anterior (sin fecha) cuenta desde hoy.
                self.db.execute(f"UPDATE {tabla} SET apartado_en = ? WHERE apartado_en IS NULL", (ahora,))
                borradas += self.db.execute(f"DELETE FROM {tabla} WHERE apartado_en <= ?", (limite,)).rowcount
            self.db.commit()
        return borradas

    def recuperar(self, uid: str) -> int:
        """Regresa a la cola los eventos apartados de esta cuenta. Devuelve cuántos."""
        with self.lock:
            rows = self.db.execute("SELECT id, payload FROM otra_cuenta").fetchall()
        mios = []
        for i, p in rows:
            try:
                if self._open(p).get("userId") == uid:
                    mios.append(i)
            except Exception:  # noqa: BLE001
                continue
        if mios:
            self._mover(mios, "cola", origen="otra_cuenta")
        return len(mios)

    def guardar_abierto(self, estado: dict | None) -> None:
        with self.lock:
            if estado is None:
                self.db.execute("DELETE FROM abierto")
            else:
                self.db.execute("INSERT OR REPLACE INTO abierto VALUES (1, ?)", (self._seal(estado),))
            self.db.commit()

    def leer_abierto(self) -> dict | None:
        with self.lock:
            fila = self.db.execute("SELECT payload FROM abierto WHERE id = 1").fetchone()
        if not fila:
            return None
        try:
            return self._open(fila[0])
        except Exception:  # noqa: BLE001 - ilegible: se pierde ese tramo, como antes
            return None

    def descartar_desde(self, uid: str, desde_ms: int) -> int:
        """Borra los eventos de esta cuenta encolados desde desde_ms. Devuelve cuántos."""
        with self.lock:
            rows = self.db.execute("SELECT id, payload FROM cola").fetchall()
        borrar = []
        for i, p in rows:
            try:
                d = self._open(p)
            except Exception:  # noqa: BLE001
                continue
            if d.get("userId") == uid and d.get("createdAt", 0) >= desde_ms:
                borrar.append(i)
        self.drop(borrar)
        return len(borrar)

    def drop(self, ids: list[str]) -> None:
        with self.lock:
            self.db.executemany("DELETE FROM cola WHERE id = ?", [(i,) for i in ids])
            self.db.commit()

    def size(self) -> int:
        with self.lock:
            return self.db.execute("SELECT COUNT(*) FROM cola").fetchone()[0]


# ---------------------------------------------------------------- sensores (del agente original)
url_actual = ""  # extensión 1.1 (manda la URL sin el título de la pestaña): vale para cualquier ventana
MAX_CUERPO = 16 * 1024  # la extensión manda {"url": ..., "title": ...}; nada legítimo pesa más
MAX_TITULO_PESTANA = 4096  # Chromium no permite títulos de pestaña más largos


class Pestanas:
    """URL de la pestaña activa de cada navegador o perfil, con el título de esa pestaña.

    Una sola URL global se pegaba a la ventana equivocada: la de otro navegador, una ventana
    de incógnito (que la extensión no ve) o la pestaña nueva antes de que llegara su reporte.
    Ahora la URL solo se usa si el título de su pestaña coincide con el de la ventana al
    frente (Chromium lo arma como «<pestaña> - Brave»); si ninguna coincide, no se sabe.

    PRIV-10: la extensión 1.3 avisa cuando la pestaña es de una ventana de incógnito (si tiene
    permiso ahí) y no manda su URL; esa ventana queda marcada como privada.
    """

    MAXIMO = 30

    def __init__(self):
        self.lock = threading.Lock()
        # (título normalizado, url, privada), del más viejo al más nuevo
        self.reportes: list[tuple[str, str, bool]] = []

    @staticmethod
    def _normal(texto: str) -> str:
        return " ".join(texto.split()).casefold()

    def reportar(self, titulo: str, url: str, privada: bool = False) -> None:
        t = self._normal(titulo)
        if not t:
            return
        reporte = (t, "" if privada else url, privada)
        with self.lock:
            self.reportes = [r for r in self.reportes if r[0] != t][-(self.MAXIMO - 1):] + [reporte]

    def coincidencia(self, ventana: str) -> tuple[str, str, bool] | None:
        """El reporte de la pestaña que está en la ventana con este título, o None si no hay."""
        v = self._normal(ventana)
        mejor: tuple[str, str, bool] | None = None
        with self.lock:
            for r in self.reportes:
                t = r[0]
                # Edge: «<pestaña> y 3 páginas más - Perfil - Microsoft Edge»; título recortado a 511.
                coincide = v == t or any(v.startswith(t + sep) for sep in (" - ", " y ", " and ", " — "))
                if coincide or (len(v) >= 500 and t.startswith(v)):
                    if mejor is None or len(t) >= len(mejor[0]):
                        mejor = r
        return mejor

    def url_para(self, ventana: str) -> str | None:
        """URL de la pestaña que está en la ventana con este título; None si no se sabe o es privada."""
        r = self.coincidencia(ventana)
        return None if r is None or r[2] else r[1]

    def es_privada(self, ventana: str) -> bool:
        """PRIV-10: la extensión reportó la pestaña de esta ventana como de incógnito."""
        r = self.coincidencia(ventana)
        return r is not None and r[2]

    def vaciar(self) -> None:
        with self.lock:
            self.reportes = []


pestanas = Pestanas()


def titulo_menciona_dominio(titulo: str, dominios: list) -> bool:
    """RN-08 sin URL: ¿el título nombra a un dominio excluido? («Facebook - Brave» → facebook.com)."""
    t = titulo.casefold()
    compacto = re.sub(r"[\s\-_.]", "", t)
    for d in dominios:
        d = str(d).casefold().lstrip("*.").strip()
        if not d:
            continue
        if d in t:
            return True
        for etiqueta in d.split("."):
            nombre = re.sub(r"[\-_]", "", etiqueta)
            if len(nombre) >= 4 and etiqueta not in ETIQUETAS_GENERICAS and nombre in compacto:
                return True
    return False


def sin_acentos(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c))


def titulo_privado(titulo: str) -> bool:
    """PRIV-10: ¿el título es de una ventana privada o de incógnito? Solo vale para navegadores."""
    t = " ".join(sin_acentos(titulo).casefold().split())
    return any(m in t for m in MARCAS_PRIVADAS)


def recortar_utf16(texto: str, maximo: int) -> str:
    """Corta a `maximo` unidades UTF-16, como cuentan las reglas de Firestore, sin partir un carácter (TT-11).

    len() de Python cuenta caracteres: un emoji o un carácter fuera del plano básico vale 1 aquí y 2 en las reglas.
    """
    if len(texto) * 2 <= maximo:
        return texto
    unidades = 0
    for i, c in enumerate(texto):
        unidades += 2 if ord(c) > 0xFFFF else 1
        if unidades > maximo:
            return texto[:i]
    return texto


def limpiar_url(valor: str) -> str:
    """Sitio y ruta, sin usuario, query, fragmento ni ;parámetros: pueden traer tokens o datos de clientes.

    La extensión ya los quita; se repite aquí por si llega una versión vieja o un cliente
    distinto, porque el contrato con la web es que trackerEvents.url nunca los lleve.
    """
    try:
        u = urlsplit(valor.strip())
    except ValueError:
        return ""
    if u.scheme in ("http", "https") and u.netloc:
        sitio = u.netloc.rsplit("@", 1)[-1].lower()
        ruta = re.sub(r";[^/]*", "", u.path)  # parámetros de ruta: ;jsessionid=… es un token de sesión
        return f"{u.scheme}://{sitio}{ruta or '/'}"[:1000]
    return f"{u.scheme}:" if u.scheme else ""


class LASTINPUTINFO(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]


if sys.platform == "win32":
    # GetTickCount devuelve un DWORD; sin restype ctypes lo lee como int con signo.
    ctypes.windll.kernel32.GetTickCount.restype = ctypes.c_uint


def segundos_desde(tick_actual: int, tick_entrada: int) -> float:
    """Segundos entre dos lecturas de GetTickCount.

    El contador es de 32 bits y vuelve a 0 cada ~49.7 días; la resta módulo 2³²
    da el intervalo correcto aunque haya dado la vuelta entre las dos lecturas.
    """
    return ((tick_actual - tick_entrada) & 0xFFFFFFFF) / 1000


def segundos_inactivo() -> float:
    info = LASTINPUTINFO()
    info.cbSize = ctypes.sizeof(info)
    if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info)):
        return 0.0  # sin dato no se inventa inactividad
    return segundos_desde(ctypes.windll.kernel32.GetTickCount(), info.dwTime)


def es_sesion_sin_usuario(hwnd: int, pid: int, app: str) -> bool:
    """True si no hay ventana al frente, el pid es 0 o el proceso es la pantalla de bloqueo."""
    return not hwnd or not pid or app.lower() in PROCESOS_SIN_USUARIO


def ventana_activa() -> tuple[str, str, int] | None:
    """(app, título, pid) de la ventana en primer plano, o None si la sesión está bloqueada o no hay ventana."""
    hwnd = win32gui.GetForegroundWindow()
    if not hwnd:
        return None
    try:
        _, pid = win32process.GetWindowThreadProcessId(hwnd)
    except Exception:  # noqa: BLE001 - la ventana se cerró entre las dos llamadas
        return "desconocido", "", 0
    try:
        app = psutil.Process(pid).name()
    except (psutil.Error, ValueError):
        app = "desconocido"
    if es_sesion_sin_usuario(hwnd, pid, app):
        return None
    return app, win32gui.GetWindowText(hwnd), pid


# ---------------------------------------------------------------- ruta del archivo activo (RF-CAP-09)
# Aplicación de Office → (ProgID de COM, propiedad con el documento activo).
OFFICE_COM = {
    "excel.exe": ("Excel.Application", "ActiveWorkbook"),
    "winword.exe": ("Word.Application", "ActiveDocument"),
    "powerpnt.exe": ("PowerPoint.Application", "ActivePresentation"),
}


def ruta_valida(ruta: str) -> str:
    """Ruta local o de red tal cual; si es de OneDrive/SharePoint (https), sin query ni fragmento."""
    if ruta.lower().startswith(("http://", "https://")):
        return limpiar_url(ruta)
    return ruta[:1000]


def ruta_office(app: str, title: str) -> str:
    """Ruta completa del documento activo de Excel, Word o PowerPoint, si es el de la ventana.

    Con varias instancias de Office, COM devuelve la primera: por eso se exige que el nombre
    del documento (con o sin extensión, según cómo lo muestre Windows) esté en el título.
    """
    prog = OFFICE_COM.get(app.lower())
    if not prog or win32com is None:
        return ""
    try:
        doc = getattr(win32com.client.GetActiveObject(prog[0]), prog[1])
        nombre, ruta = str(doc.Name), str(doc.FullName)
    except Exception:  # noqa: BLE001 - Office cerrado, ocupado (editando una celda) o sin documento
        return ""
    titulo = title.lower()
    if not nombre or not (nombre.lower() in titulo or Path(nombre).stem.lower() in titulo):
        return ""
    return ruta_valida(ruta)


def ruta_por_linea_de_comandos(pid: int, title: str) -> str:
    """Archivo con el que se abrió el programa (doble clic), si su nombre está en el título."""
    if not pid:
        return ""
    try:
        argumentos = psutil.Process(pid).cmdline()[1:]
    except (psutil.Error, OSError, ValueError):
        return ""
    titulo = title.lower()
    for arg in reversed(argumentos):
        ruta = Path(arg.strip('"'))
        try:
            if ruta.is_absolute() and ruta.name and ruta.name.lower() in titulo and ruta.is_file():
                return ruta_valida(str(ruta))
        except (OSError, ValueError):
            continue
    return ""


def ruta_archivo(app: str, title: str, pid: int) -> str:
    return ruta_office(app, title) or ruta_por_linea_de_comandos(pid, title)


class BuscadorRutas:
    """Busca la ruta en un hilo aparte con tiempo límite.

    Una llamada COM a un Office colgado puede no volver nunca; así el muestreo no se detiene.
    Mientras una búsqueda siga atorada, las siguientes devuelven "" sin esperar.
    """

    def __init__(self, buscar=ruta_archivo, espera: float = 1.5):
        self.buscar = buscar
        self.espera = espera
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="rutas", initializer=self._iniciar_com)
        self.pendiente = None

    @staticmethod
    def _iniciar_com() -> None:
        if pythoncom is not None:
            pythoncom.CoInitialize()

    def __call__(self, app: str, title: str, pid: int) -> str:
        if self.pendiente is not None and not self.pendiente.done():
            return ""
        self.pendiente = self.pool.submit(self.buscar, app, title, pid)
        try:
            return self.pendiente.result(timeout=self.espera) or ""
        except Exception:  # noqa: BLE001 - tiempo agotado o error: el evento va sin ruta
            return ""


class Receptor(BaseHTTPRequestHandler):
    """Recibe la URL de la pestaña activa desde la extensión (Brave/Chrome/Edge)."""

    def do_POST(self):
        global url_actual
        try:
            largo = int(self.headers.get("Content-Length", 0))
        except ValueError:
            largo = -1
        # El cuerpo se lee aunque se vaya a rechazar: si se responde y se cierra con datos sin
        # leer, Windows corta la conexión (error 10053) en lugar de cerrarla limpio.
        if not 0 <= largo <= MAX_CUERPO:
            restante = min(max(largo, 0), 1024 * 1024)  # se descarta hasta 1 MB; más ya es abuso
            while restante > 0 and (trozo := self.rfile.read(min(restante, 65536))):
                restante -= len(trozo)
            self.send_response(413)
            self.end_headers()
            return
        cuerpo = self.rfile.read(largo)
        if not self.headers.get("Origin", "").startswith("chrome-extension://"):
            self.send_response(403)
        else:
            try:
                datos = json.loads(cuerpo)
                url = datos["url"]
                titulo = datos.get("title")
                privada = datos.get("incognito", False)  # extensión 1.3 con permiso en incógnito
                if not isinstance(url, str) or not (titulo is None or isinstance(titulo, str)):
                    raise TypeError("url o title no son texto")
                if not isinstance(privada, bool):
                    raise TypeError("incognito no es booleano")
                if titulo is None:
                    if not privada:
                        url_actual = limpiar_url(url)  # extensión 1.1
                else:
                    # PRIV-10: de una pestaña de incógnito solo se guarda el título, para reconocer su ventana.
                    pestanas.reportar(titulo[:MAX_TITULO_PESTANA], "" if privada else limpiar_url(url), privada)
                self.send_response(204)
            except (ValueError, KeyError, TypeError):
                self.send_response(400)
        self.end_headers()

    def log_message(self, *args):
        pass


class ServidorLocal(HTTPServer):
    """Receptor de la extensión con el puerto en exclusiva: si ya lo tiene otro agente, no abre.

    HTTPServer usa SO_REUSEADDR, que en Windows deja abrir el mismo puerto dos veces; así
    corrían dos agentes a la vez (por ejemplo, el de Inicio y uno abierto a mano).
    """

    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def abrir_receptor() -> HTTPServer | None:
    """El receptor de la extensión, o None si el puerto ya está ocupado."""
    try:
        return ServidorLocal(("127.0.0.1", PUERTO_EXTENSION), Receptor)
    except OSError:
        return None


# ---------------------------------------------------------------- una sola instancia por sesión de Windows
# Un mutex con nombre y no el puerto: si otro programa usa el 8765 (p. ej. AnkiConnect), el
# agente creía que ya había uno corriendo y salía sin decir nada.
NOMBRE_MUTEX = r"Local\TimeTrackerAgent" +("-emulador" if CONFIG_DIR.name == "emulador" else "")
ERROR_ALREADY_EXISTS = 183
SYNCHRONIZE = 0x00100000


def _kernel32():
    if sys.platform != "win32":
        return None
    from ctypes import wintypes

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateMutexW.restype = wintypes.HANDLE
    k32.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
    k32.OpenMutexW.restype = wintypes.HANDLE
    k32.OpenMutexW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    return k32


def tomar_instancia():
    """Handle del mutex si este es el único agente; None si ya hay otro corriendo.

    Fuera de Windows (pruebas) devuelve True: la única guarda es el puerto.
    """
    k32 = _kernel32()
    if k32 is None:
        return True
    h = k32.CreateMutexW(None, False, NOMBRE_MUTEX)
    if not h:
        return True  # no se pudo crear: se sigue y el puerto hace de guarda
    if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
        k32.CloseHandle(h)
        return None
    return h  # se conserva abierto mientras viva el proceso


def soltar_instancia(h) -> None:
    k32 = _kernel32()
    if k32 is not None and h not in (None, True):
        k32.CloseHandle(h)


def agente_corriendo() -> bool:
    """¿Hay un agente corriendo en esta sesión de Windows? (para los mensajes de --configurar)."""
    k32 = _kernel32()
    if k32 is None:
        libre = abrir_receptor()
        if libre is None:
            return True
        libre.server_close()
        return False
    h = k32.OpenMutexW(SYNCHRONIZE, False, NOMBRE_MUTEX)
    if h:
        k32.CloseHandle(h)
        return True
    return False


def abrir_receptor_o_avisar() -> HTTPServer | None:
    """Arranca el receptor de la extensión. Si otro programa tiene el puerto, se captura igual
    (sin las URLs de los navegadores) y se avisa: antes el agente salía sin decir nada."""
    servidor = abrir_receptor()
    if servidor is None:
        avisar(
            f"El puerto {PUERTO_EXTENSION} lo está usando otro programa: el Time Tracker captura igual, "
            "pero sin las direcciones de los sitios (solo la aplicación y el título)."
        )
        return None
    threading.Thread(target=servidor.serve_forever, name="receptor", daemon=True).start()
    return servidor


def liberar_al_salir(bandeja, receptor: HTTPServer | None, instancia) -> None:
    """Quita el ícono, suelta el puerto y el mutex y después deja en pantalla los avisos abiertos:
    mientras el colaborador lee el motivo, el agente ya se puede volver a abrir."""
    bandeja.cerrar()
    if receptor is not None:
        receptor.shutdown()
        receptor.server_close()
    soltar_instancia(instancia)
    esperar_avisos()


# ---------------------------------------------------------------- agente
class Agent:
    def __init__(self, session: Session, queue: Queue, cfg: dict, user: dict):
        self.s = session
        self.q = queue
        self.cfg = cfg
        self.user = user
        # Mismos valores por defecto que la web (DEFAULT_PARAMS) mientras no llega trackerSettings/params.
        self.params = {"excludedApps": [], "excludedDomains": [], "idleThresholdMin": 5}
        self.params_cargados = False  # RN-08: sin conocer las exclusiones no sale nada de la PC
        # RF-CAP-08: si se arrancó sin red, el usuario se confirma activo cuando vuelve la conexión.
        self.usuario_verificado = bool(user.get("active"))
        self.inicio_ms = 0
        self.params_leidos_en = -math.inf  # reloj monótono de la última lectura exitosa
        self.segment: dict | None = None
        # Tramos de ventana ya cerrados que terminan después de la última entrada de teclado o ratón.
        # Se retienen hasta saber si fueron trabajo (vuelve la entrada) o inactividad (se llega al
        # umbral); así un IDLE que empieza en la última entrada nunca se encima con ellos.
        self.retenidos: list[dict] = []
        self.ancla = 0  # ningún tramo IDLE empieza antes de este instante (arranque, fin de pausa, IDLE anterior)
        self.ultima_muestra: int | None = None
        self.ultima_entrada_vista: int | None = None
        self.respaldo_guardado = True  # al arrancar puede haber uno de la corrida anterior
        self.paused = False
        self.tray_pause = False  # pausa privada pedida desde la bandeja; sample() hace el cambio
        self.online = True
        self.current = {"app": "", "title": "", "url": "", "idle": False}
        self.detener = threading.Event()
        self.avisado_login = False
        self.inactivo = False  # RF-CAP-08: usuario inactivo o deshabilitado; se deja de capturar
        self.revisar_ya = False  # pedir al hilo de sincronización que relea usuario y parámetros
        self.cambio_pendiente = False  # otra cuenta inició sesión en este equipo (lo aplica sample())
        self.cierre_pendiente = False  # --logout con el agente corriendo (lo aplica sample())
        self.sesion_cerrada = False  # tras un --logout no se captura hasta un nuevo inicio de sesión
        self.notificar = print  # avisos breves; la bandeja los cambia por un globo de notificación
        self.idle_desde = 0  # inicio del periodo de inactividad abierto (para el aviso al volver)
        self.rutas = BuscadorRutas()  # RF-CAP-09: ruta del archivo activo al cambiar de ventana
        # PRIV-10: navegadores en los que la extensión ya confirmó alguna ventana. En ellos, una ventana
        # que no corresponde a ninguna pestaña reportada es casi siempre de incógnito (sin permiso para
        # la extensión) u otro perfil: se registra solo la aplicación.
        self.con_extension: set[str] = set()
        # El latido pide a Firestore su hora en serverSync; si las reglas aún no lo aceptan (solo los 13 campos),
        # se manda sin él hasta que el agente se reinicie.
        self.latido_con_hora_servidor = True
        self.latido_fallando = False  # en agente.log va el primer fallo de cada racha, no uno cada 15 s

    # RF-CAP-05 / RN-08
    def excluded(self, app: str, url: str) -> bool:
        if app.lower() in {a.lower() for a in self.params.get("excludedApps", [])}:
            return True
        if not url:
            return False
        host = urlparse(url if "://" in url else f"https://{url}").hostname or ""
        for d in self.params.get("excludedDomains", []):
            d = d.lower().lstrip("*.")
            if d and (host == d or host.endswith("." + d)):
                return True
        return False

    def es_excluido(self, app: str, title: str, url: str | None) -> bool:
        """RN-08 para un tramo, un evento en cola o lo que publica el heartbeat.

        Las ventanas privadas o de incógnito nunca se registran (PRIV-10). En un navegador sin URL
        verificable (incógnito, otro perfil, sin extensión o antes de que llegue su reporte) no se
        sabe el dominio: se busca en el título.
        """
        if self.excluded(app, url or ""):
            return True
        if app.lower() in NAVEGADORES:
            if titulo_privado(title) or pestanas.es_privada(title):
                return True
            if not (url or "").startswith(("http://", "https://")):
                return titulo_menciona_dominio(title, self.params.get("excludedDomains", []))
        return False

    def url_navegador(self, app: str, title: str) -> str | None:
        """"" si no es navegador; None si es navegador y no se sabe la URL de esa ventana."""
        if app.lower() not in BROWSERS:
            return ""
        reporte = pestanas.coincidencia(title)
        if reporte is not None:
            self.con_extension.add(app.lower())  # PRIV-10: este navegador tiene la extensión
            return None if reporte[2] else reporte[1]
        return url_actual or None  # extensión 1.1, sin título: como antes

    def sin_confirmar(self, seg: dict) -> bool:
        """PRIV-10: ventana de un navegador con la extensión que no corresponde a ninguna pestaña reportada."""
        return seg.get("url") is None and seg.get("app", "").lower() in self.con_extension

    def aviso_sesion(self) -> None:
        if not self.avisado_login:
            self.avisado_login = True
            avisar(
                "La sesión del Time Tracker expiró o se revocó. Sigo capturando y guardo los eventos en la "
                "cola cifrada; para enviarlos, inicia sesión otra vez con «Time Tracker - iniciar sesión» "
                "(o: python agente_firestore.py --login)."
            )

    def alternar_pausa(self) -> bool:
        """Pausa privada desde la bandeja (RF-CAP-06). Solo se pide: sample() hace el cambio.

        sample() cierra el tramo al pausar y, al reanudar, mueve el ancla para que la pausa no
        cuente como inactividad. Si aquí se cambiara self.paused, sample() no vería la transición.
        """
        self.tray_pause = not self.tray_pause
        return self.tray_pause

    def aviso_inactividad(self, inicio: int, fin: int) -> None:
        """RF-CAP-10: al volver de una inactividad del umbral o más, recuerda que falta el motivo.

        El periodo ya va como IDLE; si el aviso se ignora queda pendiente en la bandeja de la web.
        """
        if fin - inicio >= umbral_inactividad(self.params) * 1000:
            self.notificar(texto_aviso_inactividad(inicio, fin))

    def desactivar(self, motivo: str) -> None:
        if not self.inactivo:
            self.inactivo = True
            avisar(f"El agente deja de capturar: {motivo} (RF-CAP-08).")
        self.detener.set()

    def puede_enviar(self) -> bool:
        """False mientras haga falta iniciar sesión. Toma la sesión nueva si otro proceso la guardó.

        Un cambio de cuenta o un --logout solo se anota aquí (hilo de sincronización): el hilo
        principal cierra lo capturado con la cuenta anterior antes de cambiar (sample()).
        """
        cambio = self.s.retomar()
        if cambio == "otra_cuenta":
            self.cambio_pendiente = True
        elif cambio == "cerrada" and not self.sesion_cerrada:
            self.cierre_pendiente = True
        elif cambio == "retomada":
            print("Sesión renovada: se reanuda el envío de los eventos en cola.")
            self.avisado_login = False
            self.sesion_cerrada = False
            self.revisar_ya = True  # con la sesión nueva se verifica otra vez que el usuario siga activo
        return not (
            self.s.necesita_login or self.inactivo or self.cambio_pendiente or self.cierre_pendiente or self.sesion_cerrada
        )

    def atender_sesion(self, now: int) -> None:
        """Hilo principal: aplica un --logout o un cambio de cuenta que detectó la sincronización."""
        if self.cierre_pendiente:
            self.cierre_pendiente = False
            self.close_segment(now)  # lo de antes del --logout es de esa cuenta: queda en su cola
            self.liberar()
            self.s.olvidar()
            self.sesion_cerrada = True
            avisar(
                "Se cerró la sesión del Time Tracker en este equipo: el agente deja de capturar hasta que "
                "alguien vuelva a iniciar sesión («Time Tracker - iniciar sesión» en el menú Inicio)."
            )
        if self.cambio_pendiente:
            self.cambio_pendiente = False
            guardada = leer_config_guardada()
            if not guardada.get("refreshToken"):
                return
            self.close_segment(now)  # lo capturado hasta aquí es de la cuenta anterior
            self.liberar()
            self.enviar_antes_de_cambiar()  # C3: lo pendiente de la cuenta anterior sale con su propia sesión
            self.s.adoptar(guardada)
            self.user = {}
            self.usuario_verificado = False  # se confirma que la cuenta nueva esté activa antes de enviar
            self.params_cargados = False
            self.revisar_ya = True
            self.avisado_login = False
            self.sesion_cerrada = False
            self.ancla = max(self.ancla, now)
            self.inicio_ms = now
            if n := self.q.recuperar(self.s.uid):
                print(f"Se recuperaron {n} eventos pendientes de esta cuenta.")
            if n := self.q.descartar_ajenos(self.s.uid):
                print(f"Se descartaron {n} eventos de otra cuenta que no se pudieron enviar antes del cambio.")
            print(f"Se inició sesión con otra cuenta ({guardada.get('email') or self.s.uid}): el agente sigue con ella.")

    def load_params(self) -> bool:
        """Relee si el usuario sigue activo (RF-CAP-08) y los parámetros de captura (RF-ADM-05).

        True si se pudieron leer.
        """
        if not self.puede_enviar():
            return False
        try:
            user = self.s.get_doc(f"users/{self.s.uid}")
            if not user or not user.get("active"):
                self.desactivar("tu usuario está inactivo o ya no existe")
                return False
            self.user = user
            self.usuario_verificado = True
            p = self.s.get_doc("trackerSettings/params")
            if p:
                self.params = {**self.params, **p}  # se reemplaza entero: el muestreo lo lee desde otro hilo
            self.params_cargados = True
            self.params_leidos_en = time.monotonic()
            return True
        except SesionVencida:
            self.aviso_sesion()
        except UsuarioInactivo as e:
            self.desactivar(f"la cuenta está deshabilitada ({e})")
        except Exception as e:  # noqa: BLE001
            print("No se pudieron leer los parámetros:", e)
        return False

    def params_al_dia(self) -> bool:
        """RN-08: antes de enviar, exclusiones vigentes.

        Se releen si nunca se leyeron, si tienen más de PARAMS_SECONDS, si se retomó la sesión o
        si el envío anterior falló (al volver la red, la cola acumulada no sale con exclusiones
        de horas atrás). Si no se pueden leer, no se envía nada.
        """
        vencidos = (
            not self.params_cargados
            or self.revisar_ya
            or not self.online
            or time.monotonic() - self.params_leidos_en >= PARAMS_SECONDS
        )
        if not vencidos:
            return True
        self.revisar_ya = False
        return self.load_params()

    def close_segment(self, end_ms: int) -> None:
        seg = self.segment
        self.segment = None
        if not seg:
            return
        if seg["kind"] == "IDLE":
            self.ancla = max(self.ancla, end_ms)
        if seg.get("excluded") or end_ms - seg["start"] < 1000:
            return
        cerrado = {**seg, "end": end_ms}
        if seg["kind"] == "IDLE":
            self._emitir(cerrado)
        else:
            self.retenidos.append(cerrado)

    def liberar(self, hasta_ms: int | None = None) -> None:
        """Encola los tramos retenidos que terminan a más tardar en hasta_ms (todos si es None)."""
        quedan = []
        for seg in self.retenidos:
            if hasta_ms is None or seg["end"] <= hasta_ms:
                self._emitir(seg)
            else:
                quedan.append(seg)
        self.retenidos = quedan

    def recortar_retenidos(self, inicio_idle: int) -> None:
        """La inactividad empezó en inicio_idle: lo retenido después de ese instante no fue trabajo."""
        for seg in self.retenidos:
            fin = min(seg["end"], inicio_idle)
            if fin - seg["start"] >= 1000:
                self._emitir({**seg, "end": fin})
        self.retenidos = []

    def _emitir(self, seg: dict) -> None:
        """Encola el tramo como eventos de ≤ 5 min; cada uno con id {deviceId}_{inicio del trozo}."""
        # PRIV-10: si se capturó sin conocer las exclusiones, o es una ventana de navegador que la extensión
        # no confirma (incógnito sin permiso para la extensión, otro perfil), solo se registra la aplicación.
        solo_app = bool(seg.get("anonimo")) or self.sin_confirmar(seg)
        title = "" if solo_app else seg["title"]
        url = "" if solo_app else seg["url"] or ""
        path = "" if solo_app else seg.get("path", "")
        for ini, fin in trozos(seg["start"], seg["end"]):
            dur = (fin - ini) // 1000
            if dur < 1:  # resto de menos de 1 s junto a la medianoche
                continue
            self.q.put(
                f"{self.cfg['deviceId']}_{ini}",
                {
                    "userId": seg.get("uid") or self.s.uid,  # uid: tramo recuperado de otra corrida
                    "deviceId": self.cfg["deviceId"],
                    "deviceName": socket.gethostname(),
                    "app": recortar_utf16(seg["app"], MAX_APP),
                    "title": recortar_utf16(title, MAX_TITULO),
                    "url": recortar_utf16(url, MAX_URL),
                    "path": recortar_utf16(path, MAX_RUTA),
                    "start": ini,
                    "end": fin,
                    "durationSec": int(dur),
                    "kind": seg["kind"],
                    "date": datetime.fromtimestamp(ini / 1000).strftime("%Y-%m-%d"),
                    "source": "AGENT",
                    "createdAt": int(time.time() * 1000),
                },
            )

    def guardar_abierto(self) -> None:
        """Respalda en la cola cifrada el tramo abierto y lo retenido.

        Al apagar, reiniciar o cerrar la sesión de Windows (o con Stop-Process) el proceso muere
        sin pasar por el cierre normal y se perdía el tramo abierto, hasta 5 min. Con el
        respaldo de cada muestra se pierden como mucho 5 s.
        """
        if not self.segment and not self.retenidos:
            if self.respaldo_guardado:
                self.q.guardar_abierto(None)
                self.respaldo_guardado = False
            return
        self.q.guardar_abierto({
            "uid": self.s.uid,
            "segment": self._para_respaldo(self.segment),
            "retenidos": [self._para_respaldo(r) for r in self.retenidos],
            "ultima_muestra": self.ultima_muestra,
            "ultima_entrada": self.ultima_entrada_vista,
        })
        self.respaldo_guardado = True

    def _para_respaldo(self, seg: dict | None) -> dict | None:
        """PRIV-10: al disco no va el título, la URL ni la ruta de lo que no se registraría con ellos."""
        if seg and (seg.get("excluded") or seg.get("anonimo") or self.sin_confirmar(seg)):
            return {**seg, "title": "", "url": "", "path": ""}
        return seg

    def recuperar_abierto(self, now: int) -> None:
        """Al arrancar: lo que quedó abierto se cierra como tras una suspensión (revisar_salto)."""
        estado = self.q.leer_abierto()
        self.q.guardar_abierto(None)
        if not estado:
            return
        try:
            uid = estado.get("uid") or self.s.uid
            seg = estado.get("segment")
            self.segment = {**seg, "uid": uid} if seg else None
            self.retenidos = [{**r, "uid": uid} for r in estado.get("retenidos") or []]
            self.ultima_entrada_vista = estado.get("ultima_entrada")
            self.ultima_muestra = estado.get("ultima_muestra")
            self.revisar_salto(now)  # si pasó más de 1 min, se cierra en la última muestra + 5 s
            print("Se recuperó lo que quedó abierto la última vez que el agente se cerró sin despedirse.")
        except Exception as e:  # noqa: BLE001 - un respaldo dañado no impide arrancar
            print("No se pudo recuperar el tramo abierto anterior:", str(e)[:200])
            self.segment, self.retenidos = None, []

    def revisar_salto(self, now: int) -> None:
        """Si entre dos muestras pasó más de 1 min (o el reloj retrocedió), el equipo estuvo dormido.

        El tramo abierto se cierra en la última muestra + SAMPLE_SECONDS y se empieza uno nuevo; el
        lapso no cuenta como trabajo ni como inactividad (el IDLE no puede empezar antes de ahora).
        """
        previa, self.ultima_muestra = self.ultima_muestra, now
        if previa is None or 0 <= now - previa <= SALTO_MAX_SECONDS * 1000:
            return
        corte = min(previa + SAMPLE_SECONDS * 1000, now) if now > previa else previa
        entrada = self.ultima_entrada_vista
        if (
            entrada is not None
            and corte - entrada > SALTO_MAX_SECONDS * 1000
            and now - entrada >= umbral_inactividad(self.params) * 1000
        ):
            # Windows se durmió (o apagó la pantalla) porque nadie usaba el equipo y la ausencia,
            # contando la suspensión, llegó al umbral: desde la última entrada no fue trabajo.
            inicio = max(entrada, self.ancla)
            if self.segment and self.segment["kind"] == "IDLE":
                self.close_segment(corte)  # el IDLE ya abierto llega hasta que se durmió
            else:
                self.close_segment(min(corte, inicio))
                self.recortar_retenidos(inicio)
                if corte - inicio >= IDLE_MIN_SECONDS * 1000:
                    self._emitir({"kind": "IDLE", "app": "", "title": "", "url": "", "start": inicio, "end": corte})
        else:
            self.close_segment(corte)
            self.liberar()  # hubo entrada poco antes de dormir o la ausencia no llegó al umbral: fue trabajo
        self.ancla = now
        print(f"El equipo estuvo suspendido o el reloj cambió ({(now - previa) // 60000} min): ese lapso no se cuenta.")

    def sample(self, now: int | None = None) -> None:
        if self.inactivo:
            # RF-CAP-08: el usuario quedó inactivo o deshabilitado; aunque el ciclo alcance a muestrear
            # otra vez antes de detenerse, nada de lo abierto se encola (como al salir de run()).
            self.segment = None
            self.retenidos = []
            return
        now = int(time.time() * 1000) if now is None else now
        self.revisar_salto(now)
        self.atender_sesion(now)
        # Tras un --logout no se captura: se comporta como una pausa hasta que alguien inicie sesión.
        paused = self.tray_pause or PAUSE_FILE.exists() or self.sesion_cerrada
        if paused != self.paused:
            if not self.sesion_cerrada:
                print("Pausa privada activada: no se envía nada." if paused else "Captura reanudada.")
            if not paused:
                self.ancla = max(self.ancla, now)  # la pausa no cuenta como inactividad
        self.paused = paused
        if paused:
            self.close_segment(now)
            self.liberar()
            return

        idle_s = segundos_inactivo()
        ultima_entrada = now - int(idle_s * 1000)
        self.ultima_entrada_vista = ultima_entrada  # para decidir qué fue lo previo a una suspensión
        inactivo = idle_s >= umbral_inactividad(self.params)
        ventana = None if inactivo else ventana_activa()
        if ventana is None:  # sin teclado ni ratón, o sesión bloqueada / sin ventana al frente
            # La inactividad empezó con la última entrada (no antes del arranque, de la pausa ni del IDLE anterior).
            start = max(ultima_entrada, self.ancla)
            if not self.segment or self.segment["kind"] != "IDLE":
                self.close_segment(start)
                self.recortar_retenidos(start)
                self.segment = {"kind": "IDLE", "app": "", "title": "", "url": "", "start": start, "excluded": False}
                self.idle_desde = start  # los cortes de 5 min no cambian el inicio del periodo
            elif now - self.segment["start"] >= MAX_SEGMENT_MS:
                # La ausencia sigue: se envía lo que va en trozos exactos y el IDLE continúa sin hueco.
                corte = corte_alineado(self.segment["start"], now)
                self.close_segment(corte)
                self.segment = {"kind": "IDLE", "app": "", "title": "", "url": "", "start": corte, "excluded": False}
            self.current = {**self.current, "idle": True}
            return

        if self.segment and self.segment["kind"] == "IDLE":
            self.aviso_inactividad(self.idle_desde, now)
        app, title = ventana[0], ventana[1]
        pid = ventana[2] if len(ventana) > 2 else 0
        url = self.url_navegador(app, title)
        kind = "SERVER" if app.lower() in SERVER_APPS else "WINDOW"
        # Crudo: heartbeat() aplica las exclusiones vigentes al publicarlo.
        self.current = {"app": app, "title": title, "url": url, "idle": False}
        seg = self.segment
        # Una URL desconocida (None) no parte el tramo: es la misma ventana sin reporte todavía.
        same = (
            seg and seg["kind"] == kind and seg["app"] == app and seg["title"] == title
            and (seg["url"] == url or url is None or seg["url"] is None)
        )
        if not same:
            self.close_segment(now)
            excluded = self.es_excluido(app, title, url)
            # PRIV-10: sin exclusiones conocidas el tramo solo registrará la aplicación (ni título, ni URL, ni ruta).
            anonimo = not self.params_cargados
            path = self.rutas(app, title, pid) if kind == "WINDOW" and not excluded and not anonimo else ""
            self.segment = {
                "kind": kind, "app": app, "title": title, "url": url, "path": path, "start": now,
                "excluded": excluded, "anonimo": anonimo,
            }
        else:
            if seg["url"] is None and url is not None:
                seg["url"] = url  # llegó la URL de una ventana que se abrió sin ella: vale para todo el tramo
            seg["excluded"] = self.es_excluido(app, title, seg["url"])  # con las exclusiones vigentes
            if seg.get("anonimo") and self.params_cargados:
                # Llegaron las exclusiones y ya se aplicaron a todo el tramo: desde ahora lleva título y ruta.
                seg["anonimo"] = False
                if kind == "WINDOW" and not seg["excluded"]:
                    seg["path"] = self.rutas(app, title, pid)
            if now - seg["start"] >= MAX_SEGMENT_MS:
                # Misma ventana (también Escritorio Remoto) por 5 min: se corta en el minuto exacto y sigue.
                corte = corte_alineado(seg["start"], now)
                self.close_segment(corte)
                self.segment = {**seg, "start": corte}
        # Hubo entrada después de estos tramos: fueron trabajo. Va después de cerrar el tramo para que
        # el que se acaba de cerrar (cambio de ventana o corte de 5 min) tampoco espere a la siguiente
        # muestra si la entrada fue en ese mismo instante: solo se retiene lo que termina después.
        self.liberar(ultima_entrada)

    def flush(self) -> None:
        if not self.puede_enviar():
            return  # sin sesión: los eventos esperan en la cola cifrada
        if not self.params_al_dia():
            return  # RN-08: sin exclusiones vigentes no se envía nada
        try:
            if not self._enviar_cola():
                return
            if not self.online:
                print("Conexión recuperada: se reenviaron los eventos en cola.")
            self.online = True
        except SesionVencida:
            self.aviso_sesion()
        except UsuarioInactivo as e:
            self.desactivar(f"la cuenta está deshabilitada ({e})")
        except Exception as e:  # noqa: BLE001
            if isinstance(e, ErrorFirestore) and e.status == 403:
                self.revisar_ya = True  # quizá el usuario quedó inactivo: se revisa sin esperar 10 min
            if self.online:
                print("No se pudieron enviar los eventos; quedan en la cola cifrada:", str(e)[:200])
            self.online = False

    def enviar_antes_de_cambiar(self) -> None:
        """Antes de adoptar otra cuenta: lo pendiente de la anterior se envía con su sesión (C3).

        Lo que no salga (sin red, sesión vencida) se descarta después del cambio: con la cuenta nueva
        no se puede enviar y no se guarda la actividad de otra persona en este equipo.
        """
        if self.s.necesita_login or self.inactivo or self.sesion_cerrada or not self.params_cargados:
            return
        try:
            self._enviar_cola(revisar_rechazos=False)
        except Exception as e:  # noqa: BLE001
            print("No se pudo enviar lo pendiente de la cuenta anterior:", str(e)[:200])

    def _enviar_cola(self, revisar_rechazos: bool = True) -> bool:
        """Envía un lote de la cola. False si no había nada que enviar."""
        pending = self.q.take()
        # Lo capturado antes de conocer las exclusiones (p. ej. con la sesión vencida) se filtra aquí.
        excluidos = [
            i for i, d in pending
            if d.get("kind") != "IDLE" and self.es_excluido(d.get("app", ""), d.get("title", ""), d.get("url", ""))
        ]
        if excluidos:
            self.q.drop(excluidos)
            fuera = set(excluidos)
            pending = [(i, d) for i, d in pending if i not in fuera]
        ajenos = [i for i, d in pending if d.get("userId") != self.s.uid]
        if ajenos:
            # Un solo evento de otra cuenta hace que Firestore rechace todo el lote (isMine).
            self.q.apartar(ajenos)
            print(f"Se apartan {len(ajenos)} eventos de otra cuenta; se envían si esa cuenta vuelve a iniciar sesión aquí.")
            pending = [(i, d) for i, d in pending if d.get("userId") == self.s.uid]
        if not pending:
            return False
        try:
            self.s.commit([(f"trackerEvents/{i}", d) for i, d in pending])
        except ErrorFirestore as e:
            # C3: con el usuario activo, un lote rechazado trae alguna fila que no cumple las reglas.
            if not revisar_rechazos or e.status not in (400, 403) or not self.load_params():
                raise
            self.aislar_rechazados(pending, e)
            return True
        self.q.drop([i for i, _ in pending])
        return True

    def aislar_rechazados(self, pending: list[tuple[str, dict]], error: ErrorFirestore) -> None:
        """C3: Firestore rechazó el lote (error) y el usuario sigue activo. Se envía por mitades hasta dar con
        las filas rechazadas, que se apartan con el motivo de su rechazo; las demás salen. Lo que no alcance a
        revisarse en esta vuelta (MAX_ENVIOS_AISLAR) se queda en la cola para la siguiente.
        """
        rechazadas: list[str] = []
        por_revisar: list[list[tuple[str, dict]]] = []

        def partir(lote: list[tuple[str, dict]], rechazo: ErrorFirestore) -> None:
            if len(lote) == 1:
                rechazadas.append(lote[0][0])
                self.q.rechazar([lote[0][0]], str(rechazo)[:300])  # lo que respondió Firestore a esa fila sola
            else:
                mitad = len(lote) // 2
                por_revisar.extend([lote[mitad:], lote[:mitad]])  # pop() toma primero la primera mitad

        partir(pending, error)
        envios = 0
        try:
            while por_revisar and envios < MAX_ENVIOS_AISLAR:
                lote = por_revisar.pop()
                envios += 1
                try:
                    self.s.commit([(f"trackerEvents/{i}", d) for i, d in lote])
                except ErrorFirestore as e:
                    if e.status not in (400, 403):
                        raise
                    partir(lote, e)
                    continue
                self.q.drop([i for i, _ in lote])
        finally:
            if rechazadas:
                print(
                    f"Firestore rechazó {len(rechazadas)} eventos que no cumplen sus reglas; se apartan para que "
                    f"no detengan el envío de los demás y se borran a los {DIAS_APARTADOS} días."
                )

    def heartbeat(self) -> None:
        if self.s.necesita_login or self.inactivo or not self.params_cargados:
            return
        if self.cambio_pendiente or self.cierre_pendiente or self.sesion_cerrada:
            return  # --logout o cambio de cuenta: no se publica con la sesión anterior
        status = "PAUSED" if self.paused else "CAPTURING"
        cur = self.current
        if self.paused:
            cur = {"app": "", "title": "", "url": "", "idle": False}
        elif self.es_excluido(cur["app"], cur["title"], cur["url"]):
            # RN-08 con las exclusiones vigentes: también lo calculado antes de leerlas y lo que
            # se sigue mostrando mientras el usuario está inactivo.
            cur = {"app": "", "title": "", "url": "", "idle": cur["idle"]}
        try:
            self._publicar_latido(
                [
                    (
                        # Un documento por usuario y equipo: las reglas solo dejan escribir el propio y un cambio de cuenta no pisa el del anterior.
                        f"devices/{self.s.uid}_{self.cfg['deviceId']}",
                        {
                            "userId": self.s.uid,
                            "userName": recortar_utf16(str(self.user.get("name") or self.cfg.get("email") or ""), MAX_NOMBRE),
                            "name": socket.gethostname(),
                            "os": f"{platform.system()} {platform.release()}",
                            "agentVersion": VERSION,
                            "lastSync": int(time.time() * 1000),
                            "status": status,
                            "currentApp": recortar_utf16(cur["app"], MAX_APP),
                            # PRIV-07: el monitor en vivo solo ve la aplicación; el título y la URL van
                            # únicamente en los eventos, que el colaborador revisa antes de la aprobación.
                            "currentTitle": "",
                            "currentUrl": "",
                            "idle": bool(cur["idle"]),
                            "consentAt": self.cfg.get("consentAt"),
                            "queued": self.q.size(),
                        },
                    )
                ]
            )
        except SesionVencida:
            self.aviso_sesion()
        except UsuarioInactivo as e:
            self.desactivar(f"la cuenta está deshabilitada ({e})")
        except Exception as e:  # noqa: BLE001 - sin latido se sigue capturando
            if not self.latido_fallando:
                texto = f"No se pudo publicar el latido (estado en vivo del equipo): {str(e)[:200]}"
                if isinstance(e, ErrorFirestore) and e.status == 403:
                    texto += (
                        ". Las reglas piden que lastSync esté a menos de 10 min de la hora del servidor: "
                        "revisa la fecha y la hora de Windows."
                    )
                print(texto)
            self.latido_fallando = True
        else:
            if self.latido_fallando:
                print("El latido (estado en vivo del equipo) se volvió a publicar.")
            self.latido_fallando = False

    def _publicar_latido(self, latido: list[tuple[str, dict]]) -> None:
        """Escribe devices y pide a Firestore que ponga su hora en serverSync (REQUEST_TIME).

        Las reglas de hoy aceptan exactamente los 13 campos: si rechazan el latido con serverSync (403) y sin
        él sale, se sigue sin serverSync hasta que el agente se reinicie. Si sin él tampoco sale, el problema
        es otro (p. ej. el reloj de Windows) y en el siguiente latido se vuelve a pedir.
        """
        if not self.latido_con_hora_servidor:
            self.s.commit(latido)
            return
        try:
            self.s.commit(latido, hora_servidor=("serverSync",))
        except ErrorFirestore as e:
            if e.status != 403:
                raise
            self.s.commit(latido)
            self.latido_con_hora_servidor = False
            print(
                "Las reglas de Firestore todavía no aceptan serverSync en devices: el latido se publica sin la "
                "hora del servidor hasta que se reinicie el agente."
            )

    def sincronizar(self) -> None:
        """Hilo aparte: cola, heartbeat y parámetros. Una red lenta (timeouts de 15-20 s) no frena el muestreo.

        Los intervalos se miden con el reloj monótono: si el reloj de Windows se atrasa (ajuste
        manual o de w32time), con time.time() las restas quedaban negativas y no se enviaba nada.
        """
        last_flush = last_beat = -math.inf
        # run() ya los leyó al arrancar; si no pudo (sin red), se intenta en la primera vuelta.
        last_params = time.monotonic() if self.params_cargados else -math.inf
        while not self.detener.is_set():
            t = time.monotonic()
            try:
                if self.revisar_ya or t - last_params >= PARAMS_SECONDS:
                    self.revisar_ya = False
                    last_params = t
                    self.load_params()
                    self.q.purgar_apartados()
                if t - last_flush >= FLUSH_SECONDS:
                    last_flush = t
                    self.flush()
                if t - last_beat >= HEARTBEAT_SECONDS:
                    last_beat = t
                    self.heartbeat()
            except Exception as e:  # noqa: BLE001 - el hilo no debe morir
                print("Error al sincronizar:", str(e)[:200])
            self.detener.wait(1)

    def run(self) -> None:
        self.ancla = self.inicio_ms = int(time.time() * 1000)
        if n := self.q.purgar_apartados():
            print(f"Se borraron {n} eventos apartados hace más de {DIAS_APARTADOS} días.")
        if self.s.uid and (n := self.q.recuperar(self.s.uid)):
            print(f"Se recuperaron {n} eventos pendientes de esta cuenta.")
        if self.online:
            self.load_params()  # sin red, el hilo de sincronización los lee cuando vuelva
        self.recuperar_abierto(self.ancla)
        hilo = threading.Thread(target=self.sincronizar, name="sincronizar", daemon=True)
        hilo.start()
        quien = self.user.get("name") or self.cfg.get("email") or self.s.uid
        print(f"Agente activo para {quien} en {socket.gethostname()}. Ctrl+C para salir.")
        try:
            while not self.detener.is_set():
                self.sample()
                self.guardar_abierto()
                self.detener.wait(SAMPLE_SECONDS)  # «Salir» en la bandeja no espera la siguiente muestra
        except KeyboardInterrupt:
            pass
        finally:
            fin = int(time.time() * 1000)  # antes de esperar al hilo de sincronización (hasta 45 s)
            self.detener.set()
            hilo.join(timeout=45)
            if self.inactivo:
                # RF-CAP-08: lo abierto desde que el usuario quedó inactivo no se guarda ni se envía.
                self.segment = None
                self.retenidos = []
                if not self.usuario_verificado and self.s.uid:
                    # Arrancó sin red y al conectar resultó inactivo: nada de esta corrida cuenta.
                    n = self.q.descartar_desde(self.s.uid, self.inicio_ms)
                    print(f"Se descartaron {n} eventos capturados antes de confirmar el usuario.")
            else:
                self.close_segment(fin)
                self.liberar()
                self.flush()
                self.paused = True
                self.heartbeat()
            self.q.guardar_abierto(None)  # todo quedó en la cola (o se descartó): no hay nada abierto
            print("Agente detenido.")


COLORES_BANDEJA = {"capturando": "#059669", "pausa": "#9ca3af", "aviso": "#d97706", "detenido": "#dc2626"}


def estado_agente(agent: Agent) -> tuple[str, str]:
    """Texto y color del ícono de la bandeja según lo que está haciendo el agente."""
    if agent.inactivo:
        return "detenido (usuario inactivo)", "detenido"
    if agent.sesion_cerrada:
        return "sesión cerrada, sin capturar", "pausa"
    if agent.s.necesita_login:
        return "sin sesión, guardando en la cola", "aviso"
    if agent.paused:
        return "en pausa privada", "pausa"
    if not agent.online:
        return f"sin conexión, {agent.q.size()} en cola", "aviso"
    texto = "capturando (inactivo)" if agent.current.get("idle") else "capturando"
    # C3: lo rechazado ya no detiene la cola, pero no llega a la web. La bandeja pregunta cada 2 s: contar los
    # rechazados (pocas filas, por índice) cuesta lo mismo que el size() de la cola sin conexión.
    if n := agent.q.contar("rechazados"):
        return f"{texto}; {n} eventos rechazados por Firestore (ver agente.log)", "aviso"
    return texto, "capturando"


def url_bandeja_web(cfg: dict, user: dict) -> str:
    """Bandeja de conciliación del usuario en la web: webUrl de config.json o Firebase Hosting."""
    base = str(cfg.get("webUrl") or "").strip().rstrip("/")
    if not base:
        if os.environ.get("FIRESTORE_EMULATOR_HOST"):
            base = "http://localhost:5173"  # npm run dev
        elif cfg.get("projectId"):
            base = f"https://{cfg['projectId']}.web.app"
        else:
            return ""
    seccion = {"OPERATOR": "operator", "SUPERVISOR": "supervisor"}.get(user.get("role"), "admin")
    return f"{base}/{seccion}/inbox"


def comando_login() -> list[str]:
    """Inicio de sesión en una consola nueva, aunque el agente corra con pythonw."""
    exe = Path(sys.executable)
    consola = exe.with_name("python.exe")
    return [str(consola if consola.exists() else exe), str(Path(__file__).resolve()), "--login", "--pausar"]


class Bandeja:
    """Ícono en la bandeja del sistema (RF-CAP-06): estado, pausa privada, bandeja web, sesión y salir.

    Opcional: requiere pystray y Pillow (instalar.ps1 los instala). Sin ellos la pausa se hace
    con el archivo PAUSA y los avisos van a la consola o a agente.log.
    """

    def __init__(self, agent: Agent):
        self.agent = agent
        self.icon = None
        self.hilo: threading.Thread | None = None
        self.imagenes: dict = {}

    def iniciar(self) -> bool:
        try:
            import pystray
            from PIL import Image, ImageDraw
        except ImportError:
            print(f"(Sin bandeja del sistema: instala pystray y Pillow. Para pausar crea el archivo {PAUSE_FILE})")
            return False
        agent = self.agent

        def imagen(color: str):
            if color not in self.imagenes:
                img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
                ImageDraw.Draw(img).ellipse((6, 6, 58, 58), fill=COLORES_BANDEJA[color])
                self.imagenes[color] = img
            return self.imagenes[color]

        def pausar(_icon, _item):
            agent.alternar_pausa()

        def abrir_web(_icon, _item):
            webbrowser.open(url_bandeja_web(agent.cfg, agent.user))

        def iniciar_sesion(_icon, _item):
            try:
                subprocess.Popen(comando_login(), creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
            except OSError as e:
                avisar(f"No se pudo abrir el inicio de sesión: {e}")

        def salir(icon, _item):
            print("Agente detenido desde la bandeja.")
            agent.detener.set()

        def refrescar(icon):
            icon.visible = True
            ultimo = None
            while not agent.detener.is_set():
                texto, color = estado_agente(agent)
                if (texto, color, agent.tray_pause) != ultimo:
                    ultimo = (texto, color, agent.tray_pause)
                    icon.icon = imagen(color)
                    icon.title = f"Time Tracker: {texto}"[:120]
                    icon.update_menu()
                agent.detener.wait(2)
            icon.stop()

        self.icon = pystray.Icon(
            "time-tracker",
            imagen("capturando"),
            "Time Tracker",
            menu=pystray.Menu(
                pystray.MenuItem(lambda _i: f"Time Tracker: {estado_agente(agent)[0]}", None, enabled=False),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Pausa privada", pausar, checked=lambda _i: agent.tray_pause),
                pystray.MenuItem(
                    "Abrir la bandeja de conciliación", abrir_web, visible=bool(url_bandeja_web(agent.cfg, agent.user))
                ),
                pystray.MenuItem("Iniciar sesión…", iniciar_sesion, visible=lambda _i: agent.s.necesita_login),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Salir", salir),
            ),
        )
        self.hilo = threading.Thread(target=self.icon.run, kwargs={"setup": refrescar}, name="bandeja", daemon=True)
        self.hilo.start()
        agent.notificar = self.notificar
        return True

    def notificar(self, texto: str) -> None:
        try:
            self.icon.notify(texto[:250], "Time Tracker")
        except Exception:  # noqa: BLE001 - un aviso que no sale no detiene la captura
            print(texto)

    def cerrar(self) -> None:
        """Quita el ícono antes de que termine el proceso (si no, queda uno «fantasma»)."""
        if self.icon is None:
            return
        try:
            self.icon.stop()
        except Exception:  # noqa: BLE001
            pass
        if self.hilo:
            self.hilo.join(timeout=5)


def main() -> None:
    parser = argparse.ArgumentParser(description="Agente de captura del Time Tracker")
    parser.add_argument("--login", action="store_true", help="iniciar sesión otra vez (por ejemplo, si la sesión expiró)")
    parser.add_argument(
        "--configurar", action="store_true", help="aceptar el aviso e iniciar sesión si hace falta; termina sin capturar"
    )
    parser.add_argument("--logout", action="store_true", help="olvidar la sesión guardada")
    parser.add_argument("--pausar", action="store_true", help="esperar Enter antes de cerrar (acceso directo con consola)")
    args = parser.parse_args()
    if not args.pausar:
        ejecutar(args)
        return
    # El acceso «Time Tracker - iniciar sesión» abre una consola que se cierra al terminar: que se alcance a leer.
    codigo = 0
    try:
        ejecutar(args)
    except SystemExit as e:
        if isinstance(e.code, str):
            print(e.code)
            codigo = 1
        else:
            codigo = e.code or 0
    except Exception:  # noqa: BLE001
        import traceback

        traceback.print_exc()
        codigo = 1
    try:
        input("\nPresiona Enter para cerrar esta ventana...")
    except (EOFError, KeyboardInterrupt):
        pass
    sys.exit(codigo)


def ejecutar(args: argparse.Namespace) -> None:
    preparar_salida()
    cfg = load_config()
    if args.logout:
        for k in ("refreshToken", "uid", "email"):
            cfg.pop(k, None)
        save_config(cfg)
        print("Sesión olvidada. Si el agente está corriendo, deja de capturar en menos de un minuto.")
        return

    interactivo = sys.stdin is not None and sys.stdin.isatty()

    # RNF-11 / HU-34: consentimiento antes de capturar.
    if not cfg.get("consentAt"):
        if not interactivo:
            salir_con_aviso(
                "Falta aceptar el aviso de privacidad del Time Tracker. Abre «Time Tracker - iniciar sesión» "
                "en el menú Inicio (o ejecuta: python agente_firestore.py --configurar)."
            )
        print(AVISO)
        if input("¿Aceptas el aviso y la captura? (s/n): ").strip().lower() not in ("s", "si", "sí"):
            sys.exit("Sin consentimiento no se captura nada.")
        cfg["consentAt"] = int(time.time() * 1000)
        save_config(cfg)

    session = Session(cfg)
    intentos = 3 if interactivo else 1  # sin consola no se espera: se captura a la cola
    conectado = True
    if args.login or not cfg.get("refreshToken"):
        if not interactivo:
            salir_con_aviso(
                "No hay una sesión guardada del Time Tracker. Abre «Time Tracker - iniciar sesión» en el "
                "menú Inicio (o ejecuta: python agente_firestore.py --login)."
            )
        session.login()
    else:
        try:
            _, conectado = intentar_al_arrancar(session.token, intentos)
        except SesionVencida:
            if interactivo:
                print("La sesión guardada ya no es válida.")
                session.login()
            # Sin consola (pythonw) no se puede pedir nada: se captura a la cola y se avisa.
        except UsuarioInactivo as e:
            salir_con_aviso(f"Tu cuenta del Time Tracker está deshabilitada ({e}): no se captura nada (RF-CAP-08).")

    user: dict = {}
    if conectado and not session.necesita_login:
        try:
            user, conectado = intentar_al_arrancar(lambda: session.get_doc(f"users/{session.uid}"), intentos)
        except SesionVencida:
            pass  # se revocó justo ahora: el agente captura a la cola y avisa
        if conectado and not (user or {}).get("active"):
            salir_con_aviso("Tu usuario del Time Tracker no existe o está inactivo: no se captura nada (RF-CAP-08).")
        user = user or {}
    if not conectado:
        print(
            "Sin conexión: la sesión guardada se verificará cuando vuelva la red. Mientras, los eventos "
            "se guardan en la cola cifrada y no se envía nada."
        )

    if args.configurar:
        if agente_corriendo():
            siguiente = "El agente que ya está corriendo la toma en menos de un minuto."
        else:
            siguiente = "El agente arranca solo al entrar a Windows (o ábrelo con «Time Tracker - agente» del menú Inicio)."
        print(f"Listo: sesión de {cfg.get('email') or session.uid} guardada. {siguiente}")
        return

    instancia = tomar_instancia()
    if instancia is None:
        if args.login:
            print("Sesión guardada. El agente que ya está corriendo la tomará en menos de un minuto.")
            return
        salir_con_aviso("Ya hay un agente del Time Tracker corriendo en este equipo.")
    receptor = abrir_receptor_o_avisar()

    agent = Agent(session, Queue(), cfg, user)
    agent.online = conectado
    if session.necesita_login:
        agent.aviso_sesion()
    bandeja = Bandeja(agent)
    bandeja.iniciar()
    try:
        agent.run()
    finally:
        liberar_al_salir(bandeja, receptor, instancia)


if __name__ == "__main__":
    main()
