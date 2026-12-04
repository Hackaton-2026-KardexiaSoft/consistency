"""Pruebas de la lógica del agente que no depende de Windows.

Se simulan el reloj, la última entrada de teclado o ratón y la ventana al frente;
Firebase se reemplaza por dobles en memoria. Correr desde la carpeta agent:

    python -m pytest tests -q
"""
from __future__ import annotations

import base64
import json
import os
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

import pytest
import requests

import agente_firestore as af

AGENT_DIR = Path(__file__).resolve().parent.parent
T0 = int(datetime(2026, 12, 3, 10, 0, 0).timestamp() * 1000)  # jueves 10:00 hora local
SEG = 1000
MIN = 60 * SEG
DEVICE = "pc-prueba"
CAMPOS_EVENTO = {
    "userId", "deviceId", "deviceName", "app", "title", "url", "path", "start", "end",
    "durationSec", "kind", "date", "source", "createdAt",
}
CAMPOS_DEVICE = {
    "userId", "userName", "name", "os", "agentVersion", "lastSync", "status", "currentApp",
    "currentTitle", "currentUrl", "idle", "consentAt", "queued",
}
RUTA_OFFICE = af.ruta_office
RUTA_POR_LINEA_DE_COMANDOS = af.ruta_por_linea_de_comandos


@pytest.fixture(autouse=True)
def sin_rutas_reales(monkeypatch):
    """Que ninguna prueba lea el Excel o Word que esté abierto en esta máquina."""
    monkeypatch.setattr(af, "ruta_office", lambda app, title: "")
    monkeypatch.setattr(af, "ruta_por_linea_de_comandos", lambda pid, title: "")


# ------------------------------------------------------------------ dobles y utilidades
class SesionFalsa:
    """Sesión sin red: lo que se enviaría a Firestore queda en `enviados`."""

    def __init__(self, uid: str = "u1"):
        self.uid = uid
        self.necesita_login = False
        self.enviados: list[tuple[str, dict]] = []
        self.hora_servidor: list[tuple[str, ...]] = []  # los campos con la hora del servidor de cada commit
        self.docs: dict[str, dict | None] = {"users/u1": {"active": True, "name": "Ana"}, "trackerSettings/params": None}

    def retomar(self):
        return None

    def get_doc(self, path):
        return self.docs.get(path)

    def commit(self, docs, merge_fields=False, hora_servidor=()):
        self.enviados.extend(docs)
        self.hora_servidor.append(hora_servidor)


class Resp:
    def __init__(self, status: int, data: dict | None = None):
        self.status_code = status
        self._data = data if data is not None else {}
        self.text = json.dumps(self._data)

    def json(self):
        return self._data


def campos(doc: dict) -> dict:
    return {"fields": {k: af.to_value(v) for k, v in doc.items()}}


class FirebaseFalso:
    """Auth (securetoken) y Firestore REST en memoria."""

    def __init__(self):
        self.refresh_validos = {"bueno"}
        self.uid_de = {"bueno": "u1"}  # refresh token → uid de la cuenta
        self.deshabilitados: set[str] = set()
        self.usuarios = {"u1": {"active": True, "name": "Ana"}}
        self.params = {"excludedApps": [], "excludedDomains": [], "idleThresholdMin": 5, "inheritWindowMin": 10}
        self.escrituras: list[dict] = []
        self.status_commit = 200
        self.rechaza: set[str] = set()  # ids de eventos que las reglas rechazan (C3)
        self.rechaza_hora_servidor = False  # reglas de hoy: devices con los 13 campos, sin serverSync
        self.commits = 0
        self.token_de: dict[str, str] = {}  # id del evento → sesión con la que se escribió

    def post(self, url, json=None, data=None, headers=None, timeout=None):  # noqa: A002 - firma de requests
        if "securetoken.googleapis.com" in url:
            token = data["refresh_token"]
            if token in self.deshabilitados:
                return Resp(400, {"error": {"message": "USER_DISABLED"}})
            if token not in self.refresh_validos:
                return Resp(400, {"error": {"message": "INVALID_REFRESH_TOKEN"}})
            uid = self.uid_de.get(token, "u1")
            return Resp(200, {"id_token": f"id-{token}", "user_id": uid, "refresh_token": token, "expires_in": "3600"})
        if url.endswith(":commit"):
            assert headers["Authorization"].startswith("Bearer id-")
            self.commits += 1
            if self.status_commit != 200:
                return Resp(self.status_commit, {"error": {"message": "PERMISSION_DENIED"}})
            ids = [w["update"]["name"].rsplit("/", 1)[1] for w in json["writes"]]
            if self.rechaza.intersection(ids):  # Firestore rechaza el lote completo
                return Resp(403, {"error": {"message": "PERMISSION_DENIED"}})
            if self.rechaza_hora_servidor and any(
                "/devices/" in w["update"]["name"] and "updateTransforms" in w for w in json["writes"]
            ):
                return Resp(403, {"error": {"message": "PERMISSION_DENIED"}})
            self.escrituras.extend(json["writes"])
            self.token_de.update({i: headers["Authorization"] for i in ids})
            return Resp(200, {})
        raise AssertionError(f"POST inesperado: {url}")

    def get(self, url, headers=None, timeout=None):
        assert headers["Authorization"].startswith("Bearer id-")
        if "/users/" in url:
            usuario = self.usuarios.get(url.rsplit("/", 1)[1])
            return Resp(200, campos(usuario)) if usuario else Resp(404)
        if url.endswith("/trackerSettings/params"):
            return Resp(200, campos(self.params))
        return Resp(404)

    def eventos(self) -> list[str]:
        return [w["update"]["name"].rsplit("/", 1)[1] for w in self.escrituras if "/trackerEvents/" in w["update"]["name"]]


def sin_consola(monkeypatch):
    """Dentro del ciclo nunca se debe pedir correo ni contraseña."""

    def prohibido(*_a, **_k):
        raise AssertionError("se pidió un dato por consola")

    monkeypatch.setattr("builtins.input", prohibido)
    monkeypatch.setattr(af.getpass, "getpass", prohibido)


@pytest.fixture
def cola(tmp_path, monkeypatch):
    monkeypatch.setattr(af, "win32crypt", None)  # sin DPAPI: la cola guarda base64
    q = af.Queue(tmp_path / "cola.db")
    yield q
    q.db.close()


@pytest.fixture
def config_tmp(tmp_path, monkeypatch):
    monkeypatch.setattr(af, "CONFIG_DIR", tmp_path)
    monkeypatch.setattr(af, "CONFIG_FILE", tmp_path / "config.json")
    monkeypatch.setattr(af, "read_env_file", lambda: {})
    return tmp_path / "config.json"


@pytest.fixture
def agente(tmp_path, monkeypatch, cola):
    monkeypatch.setattr(af, "PAUSE_FILE", tmp_path / "PAUSA")
    monkeypatch.setattr(af, "url_actual", "")
    a = af.Agent(SesionFalsa(), cola, {"deviceId": DEVICE, "apiKey": "k", "projectId": "p"}, {"name": "Ana"})
    a.ancla = T0  # como run() al arrancar
    a.params_cargados = True
    return a


class Escena:
    """Reloj, última entrada de teclado/ratón y ventana al frente; muestrea cada 5 s como el agente."""

    def __init__(self, agente, monkeypatch, ventana=("EXCEL.EXE", "Libro1.xlsx - Excel")):
        self.a = agente
        self.now = T0
        self.ultima_entrada = T0
        self.ventana = ventana
        monkeypatch.setattr(af, "segundos_inactivo", lambda: (self.now - self.ultima_entrada) / 1000)
        monkeypatch.setattr(af, "ventana_activa", lambda: self.ventana)

    def muestrear(self, ms: int, entrada: bool = True, paso: int = af.SAMPLE_SECONDS * SEG) -> None:
        fin = self.now + ms
        while self.now < fin:
            self.now += paso
            if entrada:
                self.ultima_entrada = self.now
            self.a.sample(self.now)

    def cerrar(self) -> None:
        """Como al detener el agente."""
        self.a.close_segment(self.now)
        self.a.liberar()

    def eventos(self) -> list[dict]:
        return sorted((d for _, d in self.a.q.take(100_000)), key=lambda d: d["start"])


def evento(**cambios) -> dict:
    base = {
        "userId": "u1", "deviceId": DEVICE, "deviceName": "PC", "app": "excel.exe", "title": "Libro1", "url": "",
        "path": "", "start": T0, "end": T0 + MIN, "durationSec": 60, "kind": "WINDOW", "date": "2026-12-03",
        "source": "AGENT", "createdAt": T0,
    }
    return {**base, **cambios}


def sin_enciman(eventos: list[dict]) -> bool:
    ordenados = sorted(eventos, key=lambda d: d["start"])
    return all(a["end"] <= b["start"] for a, b in zip(ordenados, ordenados[1:]))


# ------------------------------------------------------------------ importación
def test_se_importa_sin_pywin32(tmp_path):
    codigo = (
        "import sys\n"
        "for m in ('win32gui', 'win32process', 'win32crypt', 'pythoncom', 'win32com', 'win32com.client'):\n"
        "    sys.modules[m] = None\n"
        "import agente_firestore as a\n"
        "assert a.win32gui is None and a.win32process is None and a.win32crypt is None and a.win32com is None\n"
        "assert a.ruta_office('EXCEL.EXE', 'Libro1.xlsx - Excel') == ''\n"
        "print('ok')\n"
    )
    entorno = {**os.environ, "APPDATA": str(tmp_path)}
    r = subprocess.run([sys.executable, "-c", codigo], cwd=AGENT_DIR, env=entorno, capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "ok"


# ------------------------------------------------------------------ exclusiones (RF-CAP-05 / RN-08)
@pytest.mark.parametrize(
    "app,url,esperado",
    [
        ("WhatsApp.exe", "", True),  # app excluida, sin importar mayúsculas
        ("whatsapp.exe", "", True),
        ("excel.exe", "", False),
        ("brave.exe", "https://banco.com/estado", True),
        ("brave.exe", "https://www.banco.com/x", True),  # subdominio
        ("brave.exe", "https://a.b.banco.com/", True),
        ("brave.exe", "https://notbanco.com/", False),  # termina igual pero no es subdominio
        ("brave.exe", "https://banco.com.mx/", False),
        ("brave.exe", "https://mail.google.com/mail/u/0", True),  # regla *.google.com
        ("brave.exe", "https://google.com/", True),
        ("brave.exe", "facebook.com/perfil", True),  # sin esquema
        ("brave.exe", "https://WWW.FACEBOOK.COM/", True),
        ("brave.exe", "https://sat.gob.mx/", False),
        ("brave.exe", "", False),
    ],
)
def test_exclusiones_por_app_y_dominio(agente, app, url, esperado):
    agente.params = {
        **agente.params,
        "excludedApps": ["WhatsApp.exe"],
        "excludedDomains": ["banco.com", "*.google.com", "Facebook.com"],
    }
    assert agente.excluded(app, url) is esperado


def test_ventana_excluida_no_se_encola_ni_aparece_en_el_monitor(agente, monkeypatch):
    agente.params = {**agente.params, "excludedApps": ["whatsapp.exe"]}
    e = Escena(agente, monkeypatch, ventana=("WhatsApp.exe", "Chat con el contador"))
    e.muestrear(2 * MIN)
    agente.heartbeat()
    _, beat = agente.s.enviados[-1]
    assert beat["currentApp"] == beat["currentTitle"] == beat["currentUrl"] == "" and beat["idle"] is False
    e.ventana = ("excel.exe", "Libro1")
    e.muestrear(MIN)
    e.cerrar()
    assert [d["app"] for d in e.eventos()] == ["excel.exe"]


def test_dominio_excluido_en_el_navegador(agente, monkeypatch):
    agente.params = {**agente.params, "excludedDomains": ["banco.com"]}
    monkeypatch.setattr(af, "url_actual", "https://portal.banco.com/cuentas")
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "Portal - Brave"))
    e.muestrear(MIN)
    monkeypatch.setattr(af, "url_actual", "https://sat.gob.mx/")
    e.muestrear(MIN)
    e.cerrar()
    assert [d["url"] for d in e.eventos()] == ["https://sat.gob.mx/"]


def test_url_solo_de_navegadores(agente, monkeypatch):
    monkeypatch.setattr(af, "url_actual", "https://sat.gob.mx/")
    e = Escena(agente, monkeypatch, ventana=("excel.exe", "Libro1"))
    e.muestrear(MIN)
    e.cerrar()
    assert {d["url"] for d in e.eventos()} == {""}


# ------------------------------------------------------------------ URL de la ventana al frente (RN-08)
@pytest.fixture
def pestanas(monkeypatch):
    p = af.Pestanas()
    monkeypatch.setattr(af, "pestanas", p)
    return p


def test_la_url_solo_vale_para_la_ventana_de_su_pestana(pestanas):
    pestanas.reportar("SAT - Declaraciones", "https://sat.gob.mx/declaraciones")
    pestanas.reportar("Gmail", "https://mail.google.com/mail/u/0/")
    assert pestanas.url_para("SAT - Declaraciones - Brave") == "https://sat.gob.mx/declaraciones"
    assert pestanas.url_para("sat  -  DECLARACIONES - Google Chrome") == "https://sat.gob.mx/declaraciones"
    assert pestanas.url_para("Gmail y 3 páginas más - Personal: Microsoft Edge") == "https://mail.google.com/mail/u/0/"
    assert pestanas.url_para("Mi Banco - Estado de cuenta - Brave") is None  # incógnito u otro perfil
    assert pestanas.url_para("Gmailito - Brave") is None  # no basta con que empiece igual
    pestanas.reportar("SAT", "https://sat.gob.mx/")
    assert pestanas.url_para("SAT - Declaraciones - Brave") == "https://sat.gob.mx/declaraciones"  # la más precisa
    pestanas.reportar("SAT - Declaraciones", "https://sat.gob.mx/nueva")  # mismo título, URL nueva
    assert pestanas.url_para("SAT - Declaraciones - Brave") == "https://sat.gob.mx/nueva"
    pestanas.reportar("", "https://a.mx/")  # sin título no se puede comprobar: se ignora
    assert len(pestanas.reportes) == 3


@pytest.mark.parametrize(
    "app,title,url,esperado",
    [
        ("brave.exe", "Facebook - Mensajes de Pedro - Brave", None, True),
        ("brave.exe", "(3) Facebook - Brave", "", True),
        ("firefox.exe", "Netflix - Mozilla Firefox", "", True),
        ("brave.exe", "Mi-Banco Personal | Inicio - Brave", None, True),
        ("brave.exe", "Facebook - Brave", "https://sat.gob.mx/", False),  # con URL manda la URL
        ("excel.exe", "facebook.xlsx - Excel", "", False),  # no es navegador
        ("brave.exe", "SAT - Brave", None, False),
        ("brave.exe", "Xbox - Brave", None, False),  # x.com: etiqueta demasiado corta para buscarla
    ],
)
def test_sin_url_los_dominios_excluidos_se_buscan_en_el_titulo(agente, app, title, url, esperado):
    agente.params = {**agente.params, "excludedDomains": ["facebook.com", "netflix.com", "mibanco-personal.com", "x.com"]}
    assert agente.es_excluido(app, title, url) is esperado


def test_ventana_de_incognito_con_sitio_excluido_no_sale(agente, monkeypatch, pestanas):
    agente.params = {**agente.params, "excludedDomains": ["facebook.com"]}
    pestanas.reportar("SAT", "https://sat.gob.mx/")  # la ventana normal; la de incógnito no reporta
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "Facebook - Brave"))
    e.muestrear(2 * MIN)
    agente.heartbeat()
    _, beat = agente.s.enviados[-1]
    assert beat["currentTitle"] == "" and beat["currentApp"] == ""
    e.ventana = ("brave.exe", "SAT - Brave")
    e.muestrear(MIN)
    e.cerrar()
    assert [(d["title"], d["url"]) for d in e.eventos()] == [("SAT - Brave", "https://sat.gob.mx/")]


def test_la_url_que_llega_despues_excluye_todo_el_tramo(agente, monkeypatch, pestanas):
    agente.params = {**agente.params, "excludedDomains": ["mibanco.com"]}
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "Estado de cuenta - Brave"))
    e.muestrear(5 * SEG)  # la muestra llega antes que el reporte de la extensión
    pestanas.reportar("Estado de cuenta", "https://www.mibanco.com/cuentas")
    e.muestrear(MIN)
    e.ventana = ("excel.exe", "Libro1")
    e.muestrear(MIN)
    e.cerrar()
    assert [d["app"] for d in e.eventos()] == ["excel.exe"]  # ni un segundo del banco sale de la PC


def test_la_url_que_llega_despues_vale_desde_el_inicio_del_tramo(agente, monkeypatch, pestanas):
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "Declaraciones - Brave"))
    e.muestrear(5 * SEG)
    pestanas.reportar("Declaraciones", "https://sat.gob.mx/declaraciones")
    e.muestrear(MIN)
    e.cerrar()
    [ev] = e.eventos()
    assert ev["url"] == "https://sat.gob.mx/declaraciones" and ev["start"] == T0 + 5 * SEG


def test_dos_navegadores_con_la_extension_no_se_pisan_la_url(agente, monkeypatch, pestanas):
    agente.params = {**agente.params, "excludedDomains": ["facebook.com"]}
    pestanas.reportar("Mensajes", "https://www.facebook.com/messages")  # Brave
    pestanas.reportar("Portal del cliente", "https://cliente.mx/")  # Edge, que reportó después
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "Mensajes - Brave"))
    e.muestrear(2 * MIN)
    e.ventana = ("msedge.exe", "Portal del cliente - Personal: Microsoft Edge")
    e.muestrear(MIN)
    e.cerrar()
    assert [(d["app"], d["url"]) for d in e.eventos()] == [("msedge.exe", "https://cliente.mx/")]


def test_el_heartbeat_aplica_las_exclusiones_vigentes(agente, monkeypatch, pestanas):
    """Lo calculado antes de leer las exclusiones no se publica después, ni durante la inactividad."""
    pestanas.reportar("Banco", "https://mibanco.com/cuentas")
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "Banco - Brave"))
    e.muestrear(MIN)  # todavía sin exclusiones
    agente.params = {**agente.params, "excludedDomains": ["mibanco.com"]}  # llegan los parámetros
    e.muestrear(10 * MIN, entrada=False)  # el usuario se va con el banco al frente
    agente.heartbeat()
    _, beat = agente.s.enviados[-1]
    assert beat["idle"] is True and beat["currentApp"] == beat["currentTitle"] == beat["currentUrl"] == ""
    e.cerrar()
    assert all(d["app"] != "brave.exe" for d in e.eventos())


# ------------------------------------------------------------------ PRIV-10: sin exclusiones y ventanas privadas
def test_sin_exclusiones_solo_se_registra_la_aplicacion(agente, monkeypatch, pestanas):
    """Mientras no se pudieron leer las exclusiones no se guarda título, URL ni ruta, ni en el respaldo."""
    consultas = []
    agente.rutas = lambda app, title, pid: consultas.append(title) or r"C:\Clientes\ACME\Balanza.xlsx"
    agente.params_cargados = False
    pestanas.reportar("Banco", "https://mibanco.com/cuentas")
    e = Escena(agente, monkeypatch, ventana=("EXCEL.EXE", "Balanza ACME.xlsx - Excel", 10))
    e.muestrear(MIN)
    agente.guardar_abierto()
    respaldo = agente.q.leer_abierto()["segment"]
    assert (respaldo["app"], respaldo["title"], respaldo["url"], respaldo["path"]) == ("EXCEL.EXE", "", "", "")
    e.ventana = ("brave.exe", "Banco - Brave", 11)
    e.muestrear(MIN)
    e.cerrar()
    assert [(d["app"], d["title"], d["url"], d["path"]) for d in e.eventos()] == [
        ("EXCEL.EXE", "", "", ""),
        ("brave.exe", "", "", ""),
    ]
    assert consultas == []  # ni siquiera se buscó la ruta del documento


def test_al_llegar_las_exclusiones_el_tramo_abierto_ya_lleva_titulo_y_ruta(agente, monkeypatch):
    agente.rutas = lambda app, title, pid: r"C:\Clientes\ACME\Balanza.xlsx"
    agente.params_cargados = False
    e = Escena(agente, monkeypatch, ventana=("EXCEL.EXE", "Balanza.xlsx - Excel", 10))
    e.muestrear(MIN)
    agente.params_cargados = True  # se leyeron las exclusiones y se aplican a todo el tramo
    e.muestrear(MIN)
    e.cerrar()
    [ev] = e.eventos()
    assert (ev["title"], ev["path"], ev["start"]) == ("Balanza.xlsx - Excel", r"C:\Clientes\ACME\Balanza.xlsx", T0 + 5 * SEG)


def test_lo_excluido_no_se_guarda_con_titulo_en_el_respaldo(agente, monkeypatch):
    agente.params = {**agente.params, "excludedApps": ["whatsapp.exe"]}
    e = Escena(agente, monkeypatch, ventana=("WhatsApp.exe", "Chat con el contador"))
    e.muestrear(MIN)
    agente.guardar_abierto()
    respaldo = agente.q.leer_abierto()["segment"]
    assert respaldo["excluded"] is True and respaldo["title"] == ""


@pytest.mark.parametrize(
    "app,title,esperado",
    [
        ("msedge.exe", "Banco - [InPrivate] - Microsoft\u200b Edge", True),
        ("msedge.exe", "Nueva pestaña InPrivate y 2 páginas más - [InPrivate] - Microsoft\u200b Edge", True),
        ("firefox.exe", "Correo — Navegación privada de Mozilla Firefox", True),
        ("firefox.exe", "Correo — Mozilla Firefox Private Browsing", True),
        ("chrome.exe", "Nueva pestaña de incógnito - Google Chrome", True),
        ("chrome.exe", "New Incognito Tab - Google Chrome", True),
        ("brave.exe", "Nueva pestaña privada - Brave", True),
        ("brave.exe", "New Private Tab - Brave", True),
        ("brave.exe", "SAT - Clave privada de la e.firma - Brave", False),  # «privada» sola no basta
        ("excel.exe", "Incognito.xlsx - Excel", False),  # no es navegador
        ("msedge.exe", "Declaraciones - Personal - Microsoft\u200b Edge", False),
    ],
)
def test_ventanas_privadas_o_de_incognito_por_el_titulo(agente, pestanas, app, title, esperado):
    assert agente.es_excluido(app, title, "") is esperado


def test_la_ventana_de_incognito_que_reporta_la_extension_no_se_registra(agente, monkeypatch, pestanas):
    pestanas.reportar("Mi banco", "", privada=True)  # extensión 1.3 con permiso en incógnito
    pestanas.reportar("SAT", "https://sat.gob.mx/")
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "Mi banco - Brave"))
    e.muestrear(2 * MIN)
    agente.heartbeat()
    _, beat = agente.s.enviados[-1]
    assert beat["currentApp"] == ""
    e.ventana = ("brave.exe", "SAT - Brave")
    e.muestrear(MIN)
    e.cerrar()
    assert [(d["title"], d["url"]) for d in e.eventos()] == [("SAT - Brave", "https://sat.gob.mx/")]
    assert pestanas.url_para("Mi banco - Brave") is None


def test_ventana_que_la_extension_no_confirma_va_sin_titulo_ni_url(agente, monkeypatch, pestanas):
    """Con la extensión en Brave, una ventana sin pestaña reportada es de incógnito (sin permiso) u otro perfil."""
    pestanas.reportar("SAT", "https://sat.gob.mx/")
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "SAT - Brave"))
    e.muestrear(MIN)
    e.ventana = ("brave.exe", "Resultados del laboratorio - Brave")  # incógnito: la extensión no la ve
    e.muestrear(MIN)
    agente.guardar_abierto()
    assert agente.q.leer_abierto()["segment"]["title"] == ""
    e.ventana = ("msedge.exe", "factura.pdf - Personal - Microsoft\u200b Edge")  # Edge sin la extensión
    e.muestrear(MIN)
    e.cerrar()
    assert [(d["app"], d["title"], d["url"]) for d in e.eventos()] == [
        ("brave.exe", "SAT - Brave", "https://sat.gob.mx/"),
        ("brave.exe", "", ""),
        ("msedge.exe", "factura.pdf - Personal - Microsoft\u200b Edge", ""),
    ]


# ------------------------------------------------------------------ umbral de inactividad (a)
@pytest.mark.parametrize(
    "valor,segundos",
    [
        (5, 300), (10, 600), (3, 180), (2.5, 150), ("7", 420),
        (1, 60), (0.5, 60), (0, 60), (-4, 60),  # mínimo 60 s
        (None, 60), ("x", 60), (True, 60), (float("nan"), 60), (float("inf"), 60), ([5], 60),  # inválidos
    ],
)
def test_umbral_de_inactividad(valor, segundos):
    assert af.umbral_inactividad({"idleThresholdMin": valor}) == segundos


def test_umbral_sin_parametro_es_60_s():
    assert af.umbral_inactividad({}) == 60


@pytest.mark.parametrize("minutos", [1, 3, 5, 10])
def test_el_idle_se_abre_justo_al_llegar_al_umbral_y_empieza_en_la_ultima_entrada(agente, monkeypatch, minutos):
    agente.params = {**agente.params, "idleThresholdMin": minutos}
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    salida = e.ultima_entrada
    e.muestrear(minutos * MIN - 5 * SEG, entrada=False)
    assert agente.segment["kind"] == "WINDOW"
    e.muestrear(5 * SEG, entrada=False)
    assert agente.segment["kind"] == "IDLE"
    assert agente.segment["start"] == salida
    assert agente.current["idle"] is True


# ------------------------------------------------------------------ corte de 5 min (f, g)
def test_una_ventana_se_corta_cada_5_min_exactos(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(12 * MIN)
    e.cerrar()
    eventos = e.eventos()
    assert [(d["start"] - T0, d["durationSec"]) for d in eventos] == [(5 * SEG, 300), (305 * SEG, 300), (605 * SEG, 115)]
    assert all(a["end"] == b["start"] for a, b in zip(eventos, eventos[1:]))


def test_con_entrada_al_cambiar_de_ventana_el_tramo_se_encola_en_esa_muestra(agente, monkeypatch):
    """Lo cerrado que termina en la última entrada (o antes) ya fue trabajo: no espera otra muestra."""
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    e.ventana = ("notepad.exe", "nota")
    e.muestrear(5 * SEG)  # una sola muestra, con entrada justo al cambiar
    assert [(d["app"], d["durationSec"]) for d in e.eventos()] == [("EXCEL.EXE", 60)]
    e.ventana = ("WINWORD.EXE", "Contrato.docx - Word")
    e.muestrear(5 * SEG, entrada=False)  # se abrió sola, sin teclado ni ratón: todavía no se sabe
    assert len(e.eventos()) == 1 and [d["app"] for d in agente.retenidos] == ["notepad.exe"]


def test_el_corte_de_5_min_se_encola_en_la_misma_muestra(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(5 * MIN + 5 * SEG)  # la muestra de T0+305 s corta el primer tramo de 5 min
    assert [d["durationSec"] for d in e.eventos()] == [300] and agente.retenidos == []


@pytest.mark.parametrize("app", ["mstsc.exe", "MSTSC.EXE", "msrdc.exe", "Msrdc.exe"])
def test_escritorio_remoto_es_server_con_el_titulo_tal_cual_y_corte_de_5_min(agente, monkeypatch, app):
    titulo = "SRV-CONTA01 - Conexión a Escritorio remoto  [Cliente: Ferretería López]"
    e = Escena(agente, monkeypatch, ventana=(app, titulo))
    e.muestrear(11 * MIN)
    e.cerrar()
    eventos = e.eventos()
    assert len(eventos) == 3
    assert {d["kind"] for d in eventos} == {"SERVER"}
    assert {d["title"] for d in eventos} == {titulo}
    assert {d["app"] for d in eventos} == {app}
    assert all(0 < d["durationSec"] <= 300 for d in eventos)


def test_trozos_contiguos_de_5_min_que_no_cruzan_la_medianoche():
    ini = int(datetime(2026, 12, 3, 23, 52, 30).timestamp() * 1000)
    fin = ini + 20 * MIN + 1234
    partes = af.trozos(ini, fin)
    medianoche = int(datetime(2026, 12, 4).timestamp() * 1000)
    assert partes[0][0] == ini and partes[-1][1] == fin
    assert all(0 < b - a <= af.MAX_SEGMENT_MS for a, b in partes)
    assert all(partes[k][1] == partes[k + 1][0] for k in range(len(partes) - 1))
    assert medianoche in [a for a, _ in partes]
    assert not any(a < medianoche < b for a, b in partes)


def test_corte_alineado():
    assert af.corte_alineado(T0, T0 + 299_999) == T0
    assert af.corte_alineado(T0, T0 + 300_000) == T0 + 300_000
    assert af.corte_alineado(T0, T0 + 905_000) == T0 + 900_000


def test_un_tramo_largo_se_encola_en_trozos_con_su_id_y_su_fecha(agente):
    ini = int(datetime(2026, 12, 3, 23, 58).timestamp() * 1000)
    agente.segment = {"kind": "IDLE", "app": "", "title": "", "url": "", "start": ini, "excluded": False}
    agente.close_segment(ini + 11 * MIN)
    eventos = dict(agente.q.take())
    esperado = [ini, ini + 2 * MIN, ini + 7 * MIN]  # 23:58-00:00, 00:00-00:05, 00:05-00:09
    assert sorted(eventos) == sorted(f"{DEVICE}_{s}" for s in esperado)
    assert [eventos[f"{DEVICE}_{s}"]["date"] for s in esperado] == ["2026-12-03", "2026-12-04", "2026-12-04"]
    assert [eventos[f"{DEVICE}_{s}"]["durationSec"] for s in esperado] == [120, 300, 240]


# ------------------------------------------------------------------ IDLE contiguo (g) y sin encimarse
@pytest.mark.parametrize("minutos_umbral", [3, 5, 10])
def test_un_idle_largo_sale_en_trozos_contiguos_del_mismo_equipo(agente, monkeypatch, minutos_umbral):
    agente.params = {**agente.params, "idleThresholdMin": minutos_umbral}
    e = Escena(agente, monkeypatch)
    e.muestrear(2 * MIN)
    salida = e.ultima_entrada
    e.muestrear(47 * MIN, entrada=False)
    # La ausencia se envía mientras sigue, no hasta que vuelve el usuario.
    assert sum(d["kind"] == "IDLE" for d in e.eventos()) >= 8
    e.muestrear(MIN)
    regreso = e.ultima_entrada - MIN + 5 * SEG  # primera muestra con entrada
    e.cerrar()

    eventos = e.eventos()
    idle = [d for d in eventos if d["kind"] == "IDLE"]
    assert idle[0]["start"] == salida
    assert idle[-1]["end"] == regreso
    assert all(d["deviceId"] == DEVICE and d["app"] == d["title"] == d["url"] == "" for d in idle)
    assert all(0 < d["durationSec"] <= 300 and d["end"] - d["start"] <= af.MAX_SEGMENT_MS for d in idle)
    for anterior, siguiente in zip(idle, idle[1:]):
        assert 0 <= siguiente["start"] - anterior["end"] <= 1000
    assert sum(d["end"] - d["start"] for d in idle) == regreso - salida
    assert sin_enciman(eventos)


def test_la_inactividad_no_se_encima_con_ventanas_ya_cortadas(agente, monkeypatch):
    # Umbral de 5 min: el tramo de ventana se corta a los 5 min mientras no hay entrada;
    # al llegar al umbral, lo posterior a la última entrada no se cuenta como ventana.
    e = Escena(agente, monkeypatch)
    e.muestrear(3 * MIN)
    salida = e.ultima_entrada
    e.muestrear(6 * MIN, entrada=False)
    e.ventana = ("WINWORD.EXE", "Contrato.docx - Word")
    e.muestrear(MIN)
    e.cerrar()
    eventos = e.eventos()
    ventanas_antes = [d for d in eventos if d["kind"] == "WINDOW" and d["start"] < salida]
    idle = [d for d in eventos if d["kind"] == "IDLE"]
    assert idle and idle[0]["start"] == salida
    assert all(d["end"] <= salida for d in ventanas_antes)
    assert sum(d["end"] - d["start"] for d in ventanas_antes) == salida - (T0 + 5 * SEG)  # el trabajo sí cuenta
    assert sin_enciman(eventos)


def test_una_pausa_corta_sin_teclado_cuenta_como_trabajo(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(4 * MIN)
    e.muestrear(4 * MIN, entrada=False)  # leyendo, sin tocar nada (menos que el umbral de 5 min)
    e.muestrear(2 * MIN)
    e.cerrar()
    eventos = e.eventos()
    assert {d["kind"] for d in eventos} == {"WINDOW"}
    assert sum(d["end"] - d["start"] for d in eventos) == e.now - (T0 + 5 * SEG)
    assert sin_enciman(eventos)


# ------------------------------------------------------------------ sesión bloqueada (d)
@pytest.mark.parametrize(
    "hwnd,pid,app,esperado",
    [
        (0, 123, "excel.exe", True),
        (5, 0, "excel.exe", True),
        (5, 4, "LockApp.exe", True),
        (5, 4, "LOGONUI.EXE", True),
        (5, 4, "System Idle Process", True),
        (5, 4, "excel.exe", False),
        (5, 4, "desconocido", False),
    ],
)
def test_sesion_sin_usuario(hwnd, pid, app, esperado):
    assert af.es_sesion_sin_usuario(hwnd, pid, app) is esperado


def test_sesion_bloqueada_es_inactividad_aunque_no_llegue_al_umbral(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(2 * MIN)
    bloqueo = e.ultima_entrada
    e.ventana = None  # ventana_activa() devuelve None: pantalla de bloqueo o sin ventana al frente
    e.muestrear(30 * SEG, entrada=False)
    assert agente.segment["kind"] == "IDLE"
    assert agente.segment["start"] == bloqueo
    e.ventana = ("excel.exe", "Libro1")
    e.muestrear(MIN)
    e.cerrar()
    eventos = e.eventos()
    assert [d["kind"] for d in eventos] == ["WINDOW", "IDLE", "WINDOW"]
    assert eventos[1]["app"] == eventos[1]["title"] == ""
    assert sin_enciman(eventos)


# ------------------------------------------------------------------ GetTickCount (c)
def test_inactividad_con_desbordamiento_de_gettickcount():
    assert af.segundos_desde(5_000, 0xFFFFFFFF - 4_999) == 10.0  # el contador dio la vuelta
    assert af.segundos_desde(10_000, 4_000) == 6.0
    assert af.segundos_desde(7, 7) == 0.0


# ------------------------------------------------------------------ saltos de reloj (h)
def test_la_suspension_cierra_el_tramo_y_no_cuenta(agente, monkeypatch, capsys):
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    antes = e.now
    e.now += 2 * 60 * MIN  # dos horas con la tapa cerrada
    e.ultima_entrada = e.now  # la despertó con el teclado
    agente.sample(e.now)
    regreso = e.now
    e.muestrear(MIN)
    e.cerrar()
    eventos = e.eventos()
    assert eventos[0]["end"] == antes + af.SAMPLE_SECONDS * SEG
    assert eventos[1]["start"] == regreso
    assert not any(d["start"] < regreso and d["end"] > antes + af.SAMPLE_SECONDS * SEG for d in eventos)
    assert "suspendido" in capsys.readouterr().out


def test_tras_la_suspension_el_idle_no_cubre_el_tiempo_dormido(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    antes = e.now
    e.now += 3 * 60 * MIN  # sin entrada: la inactividad incluye la suspensión (GetTickCount sigue contando)
    agente.sample(e.now)
    regreso = e.now
    e.muestrear(MIN, entrada=False)
    assert agente.segment["kind"] == "IDLE"
    assert agente.segment["start"] >= regreso
    e.cerrar()
    assert not any(d["start"] < regreso and d["end"] > antes + af.SAMPLE_SECONDS * SEG for d in e.eventos())


def test_suspension_por_inactividad_no_cuenta_como_trabajo(agente, monkeypatch):
    """Escribe hasta las 10:30 y se va; Windows se duerme a las 10:34 y la despiertan a las 11:34."""
    agente.params = {**agente.params, "idleThresholdMin": 10}
    e = Escena(agente, monkeypatch)
    e.muestrear(30 * MIN)
    ultima = e.ultima_entrada
    e.muestrear(4 * MIN, entrada=False)  # 4 min sin entrada: menos que el umbral, pero se va a dormir
    antes = e.now
    e.now += 60 * MIN
    e.ultima_entrada = e.now  # la despierta con el teclado
    agente.sample(e.now)
    regreso = e.now
    e.muestrear(MIN)
    e.cerrar()
    eventos = e.eventos()
    previos = [d for d in eventos if d["start"] < regreso]
    assert max(d["end"] for d in previos if d["kind"] == "WINDOW") == ultima
    idle = [d for d in previos if d["kind"] == "IDLE"]
    assert idle[0]["start"] == ultima and idle[-1]["end"] == antes + af.SAMPLE_SECONDS * SEG
    assert sin_enciman(eventos) and all(d["end"] <= antes + af.SAMPLE_SECONDS * SEG for d in previos)


def test_suspension_corta_sin_llegar_al_umbral_cuenta_como_trabajo(agente, monkeypatch):
    agente.params = {**agente.params, "idleThresholdMin": 10}
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    e.muestrear(3 * MIN, entrada=False)  # lee sin tocar el teclado
    antes = e.now
    e.now += 2 * MIN  # se duerme 2 min: la ausencia total (~5 min) no llega al umbral
    e.ultima_entrada = e.now
    agente.sample(e.now)
    e.cerrar()
    eventos = e.eventos()
    assert all(d["kind"] == "WINDOW" for d in eventos)
    assert max(d["end"] for d in eventos if d["start"] < antes) == antes + af.SAMPLE_SECONDS * SEG


def test_reloj_que_retrocede_no_deja_duraciones_negativas(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(2 * MIN)
    e.now -= 10 * MIN
    e.ultima_entrada = e.now
    agente.sample(e.now)
    e.muestrear(MIN)
    e.cerrar()
    assert all(d["end"] > d["start"] and d["durationSec"] >= 1 for d in e.eventos())


# ------------------------------------------------------------------ apagado sin cerrar el agente
def test_al_apagar_windows_el_tramo_abierto_se_recupera_al_arrancar(agente, monkeypatch, cola):
    e = Escena(agente, monkeypatch)
    e.muestrear(4 * MIN)  # el tramo de Excel sigue abierto
    agente.guardar_abierto()  # run() lo hace después de cada muestra
    ultima = e.now
    # Windows se apaga y mata al proceso sin pasar por el cierre; al día siguiente arranca otro.
    nuevo = af.Agent(SesionFalsa(), cola, agente.cfg, {"name": "Ana"})
    nuevo.recuperar_abierto(ultima + 14 * 60 * MIN)
    eventos = sorted((d for _, d in cola.take()), key=lambda d: d["start"])
    assert eventos[0]["start"] == T0 + 5 * SEG and eventos[-1]["end"] == ultima + af.SAMPLE_SECONDS * SEG
    assert sin_enciman(eventos) and all(d["userId"] == "u1" for d in eventos)
    assert cola.leer_abierto() is None and nuevo.segment is None


def test_reinicio_rapido_continua_el_mismo_tramo(agente, monkeypatch, cola):
    """instalar.ps1 detiene el agente con Stop-Process y lo vuelve a arrancar enseguida."""
    e = Escena(agente, monkeypatch)
    e.muestrear(2 * MIN)
    agente.guardar_abierto()
    nuevo = af.Agent(SesionFalsa(), cola, agente.cfg, {"name": "Ana"})
    nuevo.params_cargados = True
    e.now += 20 * SEG
    nuevo.ancla = e.now
    nuevo.recuperar_abierto(e.now)
    assert nuevo.segment["start"] == T0 + 5 * SEG  # sigue abierto: no se parte ni se pierde
    e.a = nuevo
    e.muestrear(MIN)
    e.cerrar()
    eventos = e.eventos()
    assert eventos[0]["start"] == T0 + 5 * SEG and eventos[-1]["end"] == e.now and sin_enciman(eventos)


def test_sin_nada_abierto_no_queda_respaldo(agente, monkeypatch, cola):
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    agente.guardar_abierto()
    assert cola.leer_abierto() is not None
    af.PAUSE_FILE.write_text("")  # la pausa cierra y libera todo
    e.muestrear(10 * SEG)
    agente.guardar_abierto()
    assert cola.leer_abierto() is None


# ------------------------------------------------------------------ pausa privada
def test_pausa_privada_no_registra_y_no_cuenta_como_inactividad(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    af.PAUSE_FILE.write_text("")
    e.muestrear(20 * MIN, entrada=False)
    assert agente.paused and agente.segment is None
    agente.heartbeat()
    _, beat = agente.s.enviados[-1]
    assert beat["status"] == "PAUSED" and beat["currentApp"] == beat["currentTitle"] == ""
    af.PAUSE_FILE.unlink()
    e.muestrear(5 * SEG, entrada=False)
    reanuda = e.now
    assert agente.segment["kind"] == "IDLE" and agente.segment["start"] >= reanuda
    e.cerrar()
    assert all(d["end"] <= T0 + MIN + 5 * SEG or d["start"] >= reanuda for d in e.eventos())


def test_pausa_desde_la_bandeja_tampoco_cuenta_como_inactividad(agente, monkeypatch):
    """La bandeja solo pide la pausa; sample() hace la transición (cierra y mueve el ancla)."""
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    assert agente.alternar_pausa() is True  # clic en «Pausa privada»
    e.muestrear(20 * MIN, entrada=False)
    assert agente.paused and agente.segment is None
    assert agente.alternar_pausa() is False
    e.muestrear(5 * SEG, entrada=False)
    reanuda = e.now
    assert agente.segment["kind"] == "IDLE" and agente.segment["start"] >= reanuda
    e.cerrar()
    assert all(d["end"] <= T0 + MIN + 5 * SEG or d["start"] >= reanuda for d in e.eventos())


# ------------------------------------------------------------------ hilo de sincronización
class DetenerTrasVueltas:
    """Sustituye al Event: deja correr el ciclo de sincronizar() n vueltas sin esperar."""

    def __init__(self, vueltas: int):
        self.vueltas = vueltas

    def is_set(self) -> bool:
        return self.vueltas <= 0

    def wait(self, _segundos=None) -> None:
        self.vueltas -= 1

    def set(self) -> None:
        self.vueltas = 0


def test_sincronizar_sigue_si_el_reloj_de_windows_se_atrasa(agente, monkeypatch):
    llamadas = []
    monkeypatch.setattr(agente, "flush", lambda: llamadas.append("flush"))
    monkeypatch.setattr(agente, "heartbeat", lambda: llamadas.append("beat"))
    monkeypatch.setattr(af, "FLUSH_SECONDS", 0)
    monkeypatch.setattr(af, "HEARTBEAT_SECONDS", 0)
    pared = iter(range(2_000_000_000, 0, -3600))  # cada lectura, una hora antes
    monkeypatch.setattr(af.time, "time", lambda: next(pared))
    agente.detener = DetenerTrasVueltas(3)
    agente.sincronizar()
    assert llamadas.count("flush") == 3 and llamadas.count("beat") == 3


# ------------------------------------------------------------------ formato (contrato con la web)
def test_formato_del_evento_e_id_deviceid_start(agente, monkeypatch):
    monkeypatch.setattr(af.socket, "gethostname", lambda: "PC-CONTA")
    agente.segment = {"kind": "WINDOW", "app": "excel.exe", "title": "Libro1", "url": "", "start": T0, "excluded": False}
    agente.close_segment(T0 + 90_500)
    agente.liberar()
    [(event_id, d)] = agente.q.take()
    assert event_id == f"{DEVICE}_{T0}"
    assert set(d) == CAMPOS_EVENTO
    assert d == {
        "userId": "u1", "deviceId": DEVICE, "deviceName": "PC-CONTA", "app": "excel.exe", "title": "Libro1",
        "url": "", "path": "", "start": T0, "end": T0 + 90_500, "durationSec": 90, "kind": "WINDOW",
        "date": "2026-12-03", "source": "AGENT", "createdAt": d["createdAt"],
    }
    for campo in ("start", "end", "durationSec", "createdAt"):
        assert type(d[campo]) is int


def unidades_utf16(texto: str) -> int:
    return len(texto.encode("utf-16-le")) // 2


def test_campos_largos_se_recortan_a_lo_que_aceptan_las_reglas(agente):
    agente.segment = {"kind": "WINDOW", "app": "a" * 400, "title": "t" * 2500, "url": "u" * 2500, "start": T0, "excluded": False}
    agente.close_segment(T0 + MIN)
    agente.liberar()
    [(_, d)] = agente.q.take()
    assert (len(d["app"]), len(d["title"]), len(d["url"])) == (300, 2000, 2000)


def test_los_recortes_cuentan_unidades_utf16_como_las_reglas(agente):
    """TT-11: un emoji vale 2 en las reglas; recortar por caracteres dejaba pasar títulos de más."""
    agente.segment = {"kind": "WINDOW", "app": "𝔸" * 200, "title": "x" + "😀" * 1500, "url": "https://a.mx/" + "é" * 2500, "start": T0, "excluded": False}
    agente.close_segment(T0 + MIN)
    agente.liberar()
    [(_, d)] = agente.q.take()
    assert unidades_utf16(d["app"]) == 300 and unidades_utf16(d["url"]) == 2000
    assert d["title"] == "x" + "😀" * 999 and unidades_utf16(d["title"]) == 1999  # sin partir el último emoji
    json.dumps(d, ensure_ascii=False).encode("utf-8")  # sin mitades de pares sustitutos


@pytest.mark.parametrize(
    "texto,maximo,esperado",
    [("abc", 2, "ab"), ("a😀b", 2, "a"), ("a😀b", 3, "a😀"), ("a😀b", 4, "a😀b"), ("", 5, ""), ("ñandú", 5, "ñandú")],
)
def test_recortar_utf16(texto, maximo, esperado):
    assert af.recortar_utf16(texto, maximo) == esperado


def test_tramos_de_menos_de_1_s_no_se_envian(agente):
    agente.segment = {"kind": "WINDOW", "app": "x", "title": "", "url": "", "start": T0, "excluded": False}
    agente.close_segment(T0 + 999)
    agente.liberar()
    assert agente.q.size() == 0


def test_heartbeat_con_los_campos_de_devices(agente, monkeypatch):
    e = Escena(agente, monkeypatch, ventana=("brave.exe", "SAT - Brave"))
    monkeypatch.setattr(af, "url_actual", "https://sat.gob.mx/aplicacion")
    e.muestrear(10 * SEG)
    agente.cfg["consentAt"] = T0
    agente.heartbeat()
    path, d = agente.s.enviados[-1]
    assert path == f"devices/{agente.s.uid}_{DEVICE}"
    assert set(d) == CAMPOS_DEVICE
    assert d["status"] == "CAPTURING" and d["currentApp"] == "brave.exe"
    assert d["currentTitle"] == d["currentUrl"] == ""  # PRIV-07: el monitor solo ve la aplicación
    assert d["idle"] is False and d["userName"] == "Ana" and d["consentAt"] == T0
    assert isinstance(d["lastSync"], int) and isinstance(d["queued"], int)


def test_heartbeat_pide_la_hora_del_servidor_en_serversync(con_firebase):
    fb, _s, a = con_firebase
    a.heartbeat()
    [w] = fb.escrituras
    assert w["update"]["name"].endswith(f"/devices/u1_{DEVICE}") and "updateMask" not in w
    assert set(w["update"]["fields"]) == CAMPOS_DEVICE  # los mismos 13 campos: serverSync lo pone Firestore
    assert w["updateTransforms"] == [{"fieldPath": "serverSync", "setToServerValue": "REQUEST_TIME"}]


def test_heartbeat_sin_serversync_mientras_las_reglas_no_lo_acepten(con_firebase, capsys):
    fb, _s, a = con_firebase
    fb.rechaza_hora_servidor = True  # reglas de hoy: exactamente los 13 campos
    for _ in range(3):
        a.heartbeat()
    latidos = [w for w in fb.escrituras if "/devices/" in w["update"]["name"]]
    assert len(latidos) == 3 and all("updateTransforms" not in w for w in latidos)
    assert fb.commits == 4  # solo el primer latido se reintentó, enseguida y sin serverSync
    salida = capsys.readouterr().out
    assert salida.count("todavía no aceptan serverSync") == 1 and "No se pudo publicar" not in salida


def test_heartbeat_deja_en_el_log_un_fallo_por_racha(agente, capsys):
    commit = agente.s.commit

    def rechazado(docs, merge_fields=False, hora_servidor=()):
        raise af.ErrorFirestore(403, '{"error": {"message": "PERMISSION_DENIED"}}')

    agente.s.commit = rechazado  # p. ej. el reloj de Windows está desfasado más de 10 min
    agente.heartbeat()
    agente.heartbeat()
    salida = capsys.readouterr().out
    assert salida.count("No se pudo publicar el latido") == 1 and "Firestore respondió 403" in salida
    assert "revisa la fecha y la hora de Windows" in salida
    assert "serverSync" not in salida  # sin serverSync tampoco salió: no era por él
    agente.s.commit = commit
    agente.heartbeat()
    agente.heartbeat()
    assert capsys.readouterr().out.count("se volvió a publicar") == 1
    assert agente.s.hora_servidor == [("serverSync",), ("serverSync",)]  # se sigue pidiendo la hora del servidor


def test_heartbeat_recorta_el_nombre_a_lo_que_aceptan_las_reglas(agente, monkeypatch):
    agente.user = {"name": "Ñ" * 150 + "😀" * 40}
    Escena(agente, monkeypatch).muestrear(10 * SEG)
    agente.heartbeat()
    _, d = agente.s.enviados[-1]
    assert unidades_utf16(d["userName"]) <= 200 and d["userName"].startswith("Ñ" * 150)


def test_heartbeat_con_otra_cuenta_en_el_mismo_equipo_usa_su_propio_documento(agente, monkeypatch):
    e = Escena(agente, monkeypatch)
    e.muestrear(10 * SEG)
    agente.heartbeat()
    assert agente.s.enviados[-1][0] == f"devices/u1_{DEVICE}"
    agente.s.uid = "u2"  # otra cuenta inició sesión en esta PC
    agente.heartbeat()
    path, d = agente.s.enviados[-1]
    assert path == f"devices/u2_{DEVICE}" and d["userId"] == "u2"


def test_commit_rest_con_integervalue_y_nombre_del_documento(monkeypatch, config_tmp):
    capturado = {}

    def post(url, json=None, data=None, headers=None, timeout=None):  # noqa: A002
        if "securetoken" in url:
            return Resp(200, {"id_token": "tok", "user_id": "u1", "refresh_token": "r", "expires_in": "3600"})
        capturado.update(url=url, body=json, headers=headers)
        return Resp(200, {})

    monkeypatch.setattr(af.requests, "post", post)
    s = af.Session({"apiKey": "k", "projectId": "demo-p", "refreshToken": "r", "uid": "u1"})
    s.commit([(f"trackerEvents/{DEVICE}_{T0}", evento(consentAt=None, idle=False))])
    assert capturado["url"].endswith("/v1/projects/demo-p/databases/(default)/documents:commit")
    assert capturado["headers"] == {"Authorization": "Bearer tok"}
    update = capturado["body"]["writes"][0]["update"]
    assert update["name"] == f"projects/demo-p/databases/(default)/documents/trackerEvents/{DEVICE}_{T0}"
    f = update["fields"]
    assert f["start"] == {"integerValue": str(T0)} and f["durationSec"] == {"integerValue": "60"}
    assert f["kind"] == {"stringValue": "WINDOW"} and f["idle"] == {"booleanValue": False}
    assert f["consentAt"] == {"nullValue": None}


# ------------------------------------------------------------------ cola local
def test_cola_put_take_drop_sin_dpapi(cola):
    cola.put(f"{DEVICE}_1", {"a": 1})
    cola.put(f"{DEVICE}_2", {"a": 2})
    cola.put(f"{DEVICE}_1", {"a": 3})  # mismo id: se reemplaza (reenvío sin duplicados)
    assert cola.size() == 2
    assert dict(cola.take()) == {f"{DEVICE}_1": {"a": 3}, f"{DEVICE}_2": {"a": 2}}
    crudo = cola.db.execute("SELECT payload FROM cola WHERE id = ?", (f"{DEVICE}_2",)).fetchone()[0]
    assert json.loads(base64.b64decode(crudo)) == {"a": 2}
    cola.drop([f"{DEVICE}_1", "no-existe"])
    assert [i for i, _ in cola.take()] == [f"{DEVICE}_2"]
    assert len(cola.take(limit=0)) == 0


def test_la_cola_sobrevive_a_un_reinicio(tmp_path, monkeypatch):
    monkeypatch.setattr(af, "win32crypt", None)
    q = af.Queue(tmp_path / "c.db")
    q.put("x", {"a": 1})
    q.db.close()
    q2 = af.Queue(tmp_path / "c.db")
    assert q2.take() == [("x", {"a": 1})]
    q2.db.close()


def test_filas_ilegibles_se_apartan_sin_bloquear_la_cola(cola):
    cola.put("bueno", {"a": 1})
    with cola.lock:
        cola.db.execute("INSERT INTO cola VALUES (?, ?)", ("malo", b"esto no es base64 ni json"))
        cola.db.commit()
    assert cola.take() == [("bueno", {"a": 1})]
    assert cola.db.execute("SELECT id FROM ilegibles").fetchall() == [("malo",)]
    assert cola.size() == 1


def test_apartar_y_recuperar_eventos_de_otra_cuenta(cola):
    cola.put("e1", {"userId": "u2"})
    cola.put("e2", {"userId": "u3"})
    cola.apartar(["e1", "e2"])
    assert cola.size() == 0
    assert cola.recuperar("u2") == 1
    assert dict(cola.take()) == {"e1": {"userId": "u2"}}


def test_lo_apartado_se_borra_a_los_7_dias(cola):
    for i in ("a", "b", "c"):
        cola.put(i, {"userId": "u2"})
    cola.apartar(["a"])
    cola.rechazar(["b"])
    with cola.lock:  # apartado por una versión anterior, sin fecha
        cola.db.execute("INSERT INTO ilegibles (id, payload) VALUES ('viejo', x'00')")
        cola.db.commit()
    ahora = int(time.time() * 1000)
    assert cola.purgar_apartados(ahora + 6 * 86_400_000) == 0
    assert cola.purgar_apartados(ahora + 7 * 86_400_000 + 5000) == 2
    assert cola.apartadas("otra_cuenta") == cola.apartadas("rechazados") == []
    assert cola.apartadas("ilegibles") == ["viejo"]  # cuenta desde la primera purga que lo vio
    assert [i for i, _ in cola.take()] == ["c"]


def test_el_cambio_de_cuenta_descarta_tambien_los_rechazados_de_la_anterior(cola):
    for i, uid in (("a", "u1"), ("b", "u1"), ("c", "u2"), ("d", "u2")):
        cola.put(i, {"userId": uid})
    cola.rechazar(["a", "c"], "Firestore respondió 403: PERMISSION_DENIED")
    with cola.lock:  # rechazado que ya no se puede descifrar
        cola.db.execute("INSERT INTO rechazados (id, payload) VALUES ('ilegible', x'00')")
        cola.db.commit()
    assert cola.descartar_ajenos("u2") == 3  # a y b de u1, y el rechazado ilegible
    assert cola.apartadas("rechazados") == ["c"] and [i for i, _ in cola.take()] == ["d"]


def test_cola_de_una_version_anterior_recibe_la_fecha_de_apartado(tmp_path, monkeypatch):
    import sqlite3

    monkeypatch.setattr(af, "win32crypt", None)
    db = sqlite3.connect(tmp_path / "c.db")
    db.execute("CREATE TABLE cola (id TEXT PRIMARY KEY, payload BLOB)")
    db.execute("CREATE TABLE otra_cuenta (id TEXT PRIMARY KEY, payload BLOB)")
    db.execute("INSERT INTO otra_cuenta VALUES ('x', ?)", (base64.b64encode(b'{"userId": "u2"}'),))
    db.commit()
    db.close()
    q = af.Queue(tmp_path / "c.db")
    assert q.recuperar("u2") == 1 and q.size() == 1
    q.rechazar(["x"])
    assert q.apartadas("rechazados") == ["x"] and q.purgar_apartados(dias=0) == 1
    q.db.close()


def test_cola_de_una_version_anterior_recibe_la_columna_motivo(tmp_path, monkeypatch):
    import sqlite3

    monkeypatch.setattr(af, "win32crypt", None)
    db = sqlite3.connect(tmp_path / "c.db")
    db.execute("CREATE TABLE cola (id TEXT PRIMARY KEY, payload BLOB)")
    db.execute("CREATE TABLE otra_cuenta (id TEXT PRIMARY KEY, payload BLOB)")  # antes de C3
    db.execute("CREATE TABLE rechazados (id TEXT PRIMARY KEY, payload BLOB, apartado_en INTEGER)")  # C3 sin motivo
    db.execute("INSERT INTO rechazados VALUES ('viejo', x'00', 1)")
    db.execute("INSERT INTO cola VALUES ('nuevo', ?)", (base64.b64encode(b'{"userId": "u1"}'),))
    db.commit()
    db.close()
    q = af.Queue(tmp_path / "c.db")
    for tabla in af.Queue.APARTADAS:
        assert {"apartado_en", "motivo"} <= {c[1] for c in q.db.execute(f"PRAGMA table_info({tabla})")}
    q.rechazar(["nuevo"], "Firestore respondió 400: x")
    filas = q.db.execute("SELECT id, motivo FROM rechazados ORDER BY id").fetchall()
    assert filas == [("nuevo", "Firestore respondió 400: x"), ("viejo", None)] and q.contar("rechazados") == 2
    q.db.close()


def test_take_devuelve_la_cola_en_orden_cronologico(cola):
    """El id es {deviceId}_{inicio en ms}: cada lote lleva lo más viejo, aunque se haya encolado después."""
    inicios = [T0 + 2 * MIN, T0, T0 + 3 * MIN, T0 + MIN]
    for s in inicios:
        cola.put(f"{DEVICE}_{s}", evento(start=s))
    cola.put(f"{DEVICE}_{T0}", evento(start=T0, title="Libro2"))  # reemplazarlo no lo manda al final
    assert [d["start"] for _, d in cola.take()] == sorted(inicios)
    assert [d["start"] for _, d in cola.take(limit=2)] == [T0, T0 + MIN]


def test_cola_cifrada_con_dpapi(tmp_path, monkeypatch):
    win32crypt = pytest.importorskip("win32crypt")
    monkeypatch.setattr(af, "win32crypt", win32crypt)
    q = af.Queue(tmp_path / "c.db")
    q.put("x", {"title": "Declaración anual - secreto"})
    crudo = q.db.execute("SELECT payload FROM cola").fetchone()[0]
    assert b"secreto" not in crudo
    assert q.take() == [("x", {"title": "Declaración anual - secreto"})]
    q.db.close()


# ------------------------------------------------------------------ envío
def test_flush_envia_y_vacia_la_cola(agente):
    agente.q.put(f"{DEVICE}_{T0}", evento())
    agente.flush()
    assert [p for p, _ in agente.s.enviados] == [f"trackerEvents/{DEVICE}_{T0}"]
    assert agente.q.size() == 0


def test_flush_descarta_lo_excluido_y_aparta_lo_de_otra_cuenta(agente, capsys):
    agente.params = {**agente.params, "excludedApps": ["whatsapp.exe"], "excludedDomains": ["banco.com"]}
    agente.q.put("ok", evento())
    agente.q.put("app", evento(app="WhatsApp.exe", start=T0 + 1))
    agente.q.put("dom", evento(app="brave.exe", url="https://www.banco.com/x", start=T0 + 2))
    agente.q.put("idle", evento(kind="IDLE", app="", title="", start=T0 + 3))
    agente.q.put("ajeno", evento(userId="otro", start=T0 + 4))
    agente.flush()
    assert sorted(p for p, _ in agente.s.enviados) == ["trackerEvents/idle", "trackerEvents/ok"]
    assert agente.q.size() == 0
    assert agente.q.recuperar("otro") == 1
    assert "otra cuenta" in capsys.readouterr().out


def test_sin_parametros_no_sale_nada(agente):
    agente.params_cargados = False

    def sin_red(_path):
        raise requests.ConnectionError("sin red")

    agente.s.get_doc = sin_red
    agente.q.put("e", evento())
    agente.flush()
    agente.heartbeat()
    assert agente.s.enviados == []
    assert agente.q.size() == 1


def test_sin_red_los_eventos_esperan_en_la_cola(agente, capsys):
    def sin_red(_docs, merge_fields=False):
        raise requests.ConnectionError("sin red")

    agente.s.commit = sin_red
    agente.q.put("e", evento())
    agente.flush()
    agente.flush()
    assert agente.q.size() == 1 and agente.online is False
    assert capsys.readouterr().out.count("quedan en la cola cifrada") == 1


# ------------------------------------------------------------------ sesión (e)
def test_refresh_rechazado_marca_necesita_login_sin_pedir_datos(monkeypatch, config_tmp):
    sin_consola(monkeypatch)
    llamadas = []

    def post(url, **_kw):
        llamadas.append(url)
        return Resp(400, {"error": {"message": "TOKEN_EXPIRED"}})

    monkeypatch.setattr(af.requests, "post", post)
    s = af.Session({"apiKey": "k", "projectId": "p", "refreshToken": "viejo", "uid": "u1"})
    with pytest.raises(af.SesionVencida):
        s.token()
    assert s.necesita_login
    with pytest.raises(af.SesionVencida):
        s.token()
    assert len(llamadas) == 1  # no insiste contra la red


@pytest.mark.parametrize("motivo", ["USER_DISABLED", "USER_NOT_FOUND"])
def test_cuenta_deshabilitada_en_auth(monkeypatch, config_tmp, motivo):
    sin_consola(monkeypatch)
    monkeypatch.setattr(af.requests, "post", lambda url, **_k: Resp(400, {"error": {"message": motivo}}))
    s = af.Session({"apiKey": "k", "projectId": "p", "refreshToken": "r", "uid": "u1"})
    with pytest.raises(af.UsuarioInactivo):
        s.token()


def test_error_del_servidor_de_auth_no_pide_login(monkeypatch, config_tmp):
    sin_consola(monkeypatch)
    monkeypatch.setattr(af.requests, "post", lambda url, **_k: Resp(503, {}))
    s = af.Session({"apiKey": "k", "projectId": "p", "refreshToken": "r", "uid": "u1"})
    with pytest.raises(RuntimeError):
        s.token()
    assert not s.necesita_login
    assert af.es_transitorio(RuntimeError("x")) and af.es_transitorio(requests.ConnectionError("x"))
    assert af.es_transitorio(af.ErrorFirestore(503, "")) and not af.es_transitorio(af.ErrorFirestore(403, ""))


@pytest.fixture
def con_firebase(tmp_path, monkeypatch, config_tmp, cola):
    sin_consola(monkeypatch)
    fb = FirebaseFalso()
    monkeypatch.setattr(af.requests, "post", fb.post)
    monkeypatch.setattr(af.requests, "get", fb.get)
    monkeypatch.setattr(af, "PAUSE_FILE", tmp_path / "PAUSA")
    monkeypatch.setattr(af, "url_actual", "")
    cfg = {"apiKey": "k", "projectId": "p", "refreshToken": "bueno", "uid": "u1", "email": "ana@x.mx", "deviceId": DEVICE}
    af.save_config(cfg)
    s = af.Session(cfg)
    a = af.Agent(s, cola, cfg, {"name": "Ana"})
    a.ancla = T0
    a.load_params()
    assert a.params_cargados and not a.inactivo
    return fb, s, a


def test_al_volver_la_red_se_releen_las_exclusiones_antes_de_enviar(con_firebase):
    fb, s, a = con_firebase
    a.q.put(f"{DEVICE}_1", evento(start=T0))
    fb.status_commit = 503
    a.flush()  # sin red: queda en la cola
    assert not a.online and a.q.size() == 1
    fb.params["excludedDomains"] = ["netflix.com"]  # mientras, la administradora excluye un sitio
    netflix = evento(app="brave.exe", title="Serie X - Brave", url="https://www.netflix.com/watch/1", start=T0 + MIN, end=T0 + 2 * MIN)
    a.q.put(f"{DEVICE}_2", netflix)
    fb.status_commit = 200
    a.flush()
    assert fb.eventos() == [f"{DEVICE}_1"] and a.q.size() == 0


def test_exclusiones_de_mas_de_10_min_se_releen_antes_de_enviar(con_firebase):
    fb, s, a = con_firebase
    fb.params["excludedApps"] = ["whatsapp.exe"]
    a.q.put(f"{DEVICE}_1", evento(app="WhatsApp.exe", title="Chat", start=T0))
    a.params_leidos_en -= af.PARAMS_SECONDS
    a.flush()
    assert fb.eventos() == [] and a.q.size() == 0


def test_sin_poder_releer_las_exclusiones_no_se_envia(con_firebase, monkeypatch):
    fb, s, a = con_firebase
    a.q.put(f"{DEVICE}_1", evento(start=T0))
    a.online = False  # el envío anterior falló

    def sin_red(*_a, **_k):
        raise af.requests.ConnectionError("sin red")

    monkeypatch.setattr(af.requests, "get", sin_red)
    a.flush()
    assert fb.eventos() == [] and a.q.size() == 1


def test_flush_filtra_por_titulo_los_eventos_de_navegador_sin_url(con_firebase):
    fb, s, a = con_firebase
    fb.params["excludedDomains"] = ["facebook.com"]
    a.load_params()
    a.q.put(f"{DEVICE}_1", evento(app="brave.exe", title="Facebook - Brave", url="", start=T0, end=T0 + MIN))
    a.q.put(f"{DEVICE}_2", evento(app="brave.exe", title="SAT - Brave", url="", start=T0 + MIN, end=T0 + 2 * MIN))
    a.flush()
    assert fb.eventos() == [f"{DEVICE}_2"] and a.q.size() == 0


def test_sesion_vencida_a_mitad_sigue_capturando_y_retoma_la_sesion_nueva(monkeypatch, con_firebase, capsys):
    fb, s, a = con_firebase
    fb.refresh_validos = set()  # se revoca la sesión
    s.id_token = ""  # y vence el idToken
    e = Escena(a, monkeypatch)
    e.muestrear(6 * MIN)
    for _ in range(3):
        a.flush()
        a.heartbeat()
    a.load_params()
    assert s.necesita_login
    assert a.q.size() >= 1 and fb.escrituras == []  # siguen en la cola, nada salió
    assert not a.detener.is_set()  # sigue capturando
    e.muestrear(MIN)
    assert a.segment is not None
    assert capsys.readouterr().out.count("La sesión del Time Tracker expiró") == 1  # avisa una vez

    # Otro proceso (--login o --configurar) guarda una sesión nueva en config.json.
    fb.refresh_validos = {"nuevo"}
    af.actualizar_config({"refreshToken": "nuevo"})
    antes = a.params_leidos_en
    a.flush()
    assert not s.necesita_login
    assert a.q.size() == 0 and len(fb.eventos()) >= 1
    # Antes de enviar se volvió a revisar que el usuario siga activo y se releyeron las exclusiones.
    assert a.params_leidos_en > antes and not a.revisar_ya


def escritos(fb, coleccion: str) -> list[dict]:
    return [
        {k: af.from_value(v) for k, v in w["update"]["fields"].items()}
        for w in fb.escrituras if f"/{coleccion}/" in w["update"]["name"]
    ]


def test_otra_cuenta_inicia_sesion_y_el_agente_sigue_con_ella(monkeypatch, con_firebase):
    fb, s, a = con_firebase
    fb.refresh_validos.add("de-otra")
    fb.uid_de["de-otra"] = "u9"
    fb.usuarios["u9"] = {"active": True, "name": "Beto"}
    e = Escena(a, monkeypatch)
    e.muestrear(2 * MIN)  # trabajo de u1, todavía abierto
    af.actualizar_config({"refreshToken": "de-otra", "uid": "u9", "email": "beto@x.mx"})  # --login de Beto
    a.flush()  # el hilo de sincronización lo detecta y no envía nada a medias
    assert a.cambio_pendiente and not a.inactivo and fb.escrituras == []
    e.muestrear(MIN)  # el hilo principal cierra lo de u1, lo envía con la sesión de u1 y sigue con u9
    assert s.uid == "u9" and not a.detener.is_set() and not a.cambio_pendiente
    de_ana = [d for d in escritos(fb, "trackerEvents")]
    assert de_ana and {d["userId"] for d in de_ana} == {"u1"}  # C3: salió antes del cambio
    e.muestrear(MIN)
    e.cerrar()
    a.flush()
    assert {d["userId"] for d in escritos(fb, "trackerEvents")} == {"u1", "u9"}  # verificó a Beto y envió lo suyo
    for d in escritos(fb, "trackerEvents"):
        token = fb.token_de[f"{d['deviceId']}_{d['start']}"]
        assert token == ("Bearer id-bueno" if d["userId"] == "u1" else "Bearer id-de-otra")
    assert a.q.size() == 0 and a.q.apartadas("otra_cuenta") == []  # nada de Ana se queda en este equipo


def test_cambio_de_cuenta_sin_red_descarta_lo_de_la_anterior(monkeypatch, con_firebase, capsys):
    """C3: con la cuenta nueva no se puede enviar lo de la anterior, y no se guarda la actividad de otra persona."""
    fb, s, a = con_firebase
    fb.refresh_validos.add("de-otra")
    fb.uid_de["de-otra"] = "u9"
    fb.usuarios["u9"] = {"active": True, "name": "Beto"}
    e = Escena(a, monkeypatch)
    e.muestrear(2 * MIN)
    a.q.put("de-otra-cuenta", evento(userId="u7", start=T0 - 30 * MIN, end=T0 - 29 * MIN))
    a.q.apartar(["de-otra-cuenta"])
    a.q.put("beto-de-antes", evento(userId="u9", start=T0 - 20 * MIN, end=T0 - 19 * MIN))
    a.q.apartar(["beto-de-antes"])  # Beto ya había usado este equipo
    af.actualizar_config({"refreshToken": "de-otra", "uid": "u9", "email": "beto@x.mx"})
    a.flush()
    fb.status_commit = 503  # el servidor no responde justo en el cambio
    e.muestrear(MIN)
    assert s.uid == "u9"
    salida = capsys.readouterr().out
    assert "No se pudo enviar lo pendiente de la cuenta anterior" in salida and "Se descartaron" in salida
    assert {d["userId"] for _, d in a.q.take()} == {"u9"} and a.q.apartadas("otra_cuenta") == []
    fb.status_commit = 200
    e.muestrear(MIN)
    e.cerrar()
    a.flush()
    enviados = escritos(fb, "trackerEvents")
    assert {d["userId"] for d in enviados} == {"u9"} and any(d["start"] == T0 - 20 * MIN for d in enviados)


def test_logout_con_el_agente_corriendo_deja_de_capturar_y_enviar(monkeypatch, con_firebase):
    fb, s, a = con_firebase
    e = Escena(a, monkeypatch)
    e.muestrear(2 * MIN)
    guardada = af.leer_config_guardada()
    for k in ("refreshToken", "uid", "email"):
        guardada.pop(k, None)
    af.save_config(guardada)  # como --logout
    a.flush()
    a.heartbeat()
    assert fb.escrituras == [] and a.cierre_pendiente
    e.muestrear(MIN)  # lo de antes del logout queda en la cola; desde aquí no se captura
    antes = a.q.size()
    assert antes >= 1 and a.sesion_cerrada and a.segment is None
    e.muestrear(10 * MIN)
    a.flush()
    a.heartbeat()
    assert a.q.size() == antes and fb.escrituras == [] and a.segment is None
    assert af.estado_agente(a) == ("sesión cerrada, sin capturar", "pausa")
    af.actualizar_config({"refreshToken": "bueno", "uid": "u1"})  # vuelve a iniciar sesión
    a.flush()
    assert not a.sesion_cerrada and a.q.size() == 0 and len(fb.eventos()) == antes
    e.muestrear(MIN)
    assert a.segment is not None and a.segment["start"] > T0 + 13 * MIN  # sin contar el tiempo sin sesión


def test_usuario_inactivo_al_releer_parametros_deja_de_capturar(con_firebase, capsys):
    fb, _s, a = con_firebase
    fb.usuarios["u1"]["active"] = False
    a.load_params()
    assert a.inactivo and a.detener.is_set()
    assert "deja de capturar" in capsys.readouterr().out


def test_con_el_usuario_desactivado_sample_ya_no_encola_nada(agente, monkeypatch):
    """RF-CAP-08: aunque el ciclo alcance a muestrear otra vez antes de detenerse."""
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    agente.desactivar("prueba")
    e.ventana = ("notepad.exe", "nota")
    e.muestrear(MIN)
    e.ventana = ("EXCEL.EXE", "Libro1.xlsx - Excel")
    e.muestrear(6 * MIN)
    assert e.eventos() == [] and agente.segment is None and agente.retenidos == []


def test_usuario_borrado_deja_de_capturar(con_firebase):
    fb, _s, a = con_firebase
    del fb.usuarios["u1"]
    a.load_params()
    assert a.inactivo


def test_cuenta_deshabilitada_a_mitad_deja_de_capturar(con_firebase):
    fb, s, a = con_firebase
    fb.deshabilitados = {"bueno"}
    s.id_token = ""
    a.q.put("e", evento())
    a.flush()
    assert a.inactivo and a.detener.is_set()


def test_un_403_con_el_usuario_activo_aparta_solo_las_filas_rechazadas(con_firebase, capsys):
    """C3: una fila que no cumple las reglas ya no detiene la cola."""
    fb, _s, a = con_firebase
    ids = [f"{DEVICE}_{T0 + k * MIN}" for k in range(7)]
    for k, i in enumerate(ids):
        a.q.put(i, evento(start=T0 + k * MIN, end=T0 + (k + 1) * MIN))
    fb.rechaza = {ids[2], ids[5]}
    a.flush()
    assert sorted(fb.eventos()) == sorted(set(ids) - fb.rechaza)
    assert a.q.size() == 0 and a.q.apartadas("rechazados") == sorted(fb.rechaza)
    assert fb.commits <= 1 + 2 * len(ids)  # por mitades: nunca más envíos que filas por dos
    assert "rechazó 2 eventos" in capsys.readouterr().out and a.online
    a.q.put(f"{DEVICE}_{T0 + 9 * MIN}", evento(start=T0 + 9 * MIN, end=T0 + 10 * MIN))
    antes = fb.commits
    a.flush()
    assert fb.commits == antes + 1 and a.q.size() == 0  # lo siguiente ya sale en un solo envío


def test_cada_evento_rechazado_guarda_el_motivo_de_firestore(con_firebase, monkeypatch):
    """El motivo es lo que respondió Firestore al envío de esa fila sola, no al del lote."""
    fb, _s, a = con_firebase
    post = fb.post

    def post_con_tamano_del_lote(url, json=None, **k):  # noqa: A002 - firma de requests
        r = post(url, json=json, **k)
        if r.status_code == 403:
            r.text = f"PERMISSION_DENIED en un lote de {len(json['writes'])}"
        return r

    monkeypatch.setattr(af.requests, "post", post_con_tamano_del_lote)
    ids = [f"{DEVICE}_{T0 + k * MIN}" for k in range(4)]
    for k, i in enumerate(ids):
        a.q.put(i, evento(start=T0 + k * MIN, end=T0 + (k + 1) * MIN))
    fb.rechaza = {ids[1]}
    a.flush()
    motivo = "Firestore respondió 403: PERMISSION_DENIED en un lote de 1"
    assert a.q.db.execute("SELECT id, motivo FROM rechazados").fetchall() == [(ids[1], motivo)]
    assert a.q.contar("rechazados") == 1 and sorted(fb.eventos()) == [ids[0], ids[2], ids[3]]


def test_un_403_con_el_usuario_inactivo_no_aparta_nada(con_firebase):
    fb, _s, a = con_firebase
    fb.status_commit = 403
    fb.usuarios["u1"]["active"] = False
    a.q.put("e", evento())
    a.flush()
    assert a.inactivo and a.q.size() == 1 and a.q.apartadas("rechazados") == []


def test_un_403_sin_poder_revisar_al_usuario_deja_todo_en_la_cola(con_firebase, monkeypatch):
    fb, _s, a = con_firebase
    fb.status_commit = 403
    a.q.put("e", evento())

    def sin_red(*_a, **_k):
        raise af.requests.ConnectionError("sin red")

    monkeypatch.setattr(af.requests, "get", sin_red)
    a.flush()
    assert a.revisar_ya and a.q.size() == 1 and a.q.apartadas("rechazados") == []


def test_si_se_cae_la_red_al_aislar_lo_no_revisado_se_queda_en_la_cola(con_firebase, monkeypatch):
    fb, _s, a = con_firebase
    ids = [f"{DEVICE}_{T0 + k * MIN}" for k in range(8)]
    for k, i in enumerate(ids):
        a.q.put(i, evento(start=T0 + k * MIN, end=T0 + (k + 1) * MIN))
    fb.rechaza = {ids[6]}
    post = fb.post

    def se_cae_al_tercer_envio(url, **k):
        if url.endswith(":commit") and fb.commits >= 2:
            raise af.requests.ConnectionError("sin red")
        return post(url, **k)

    monkeypatch.setattr(af.requests, "post", se_cae_al_tercer_envio)
    a.flush()
    enviados, en_cola = set(fb.eventos()), {i for i, _ in a.q.take()}
    assert enviados and not enviados & en_cola and enviados | en_cola == set(ids)  # nada se pierde
    assert a.q.apartadas("rechazados") == [] and not a.online


def sin_red_hasta(monkeypatch, fb):
    """requests.post/get fallan como sin red mientras red["hay"] sea False."""
    red = {"hay": False}

    def con_red(fn):
        def envuelta(*a, **k):
            if not red["hay"]:
                raise af.requests.ConnectionError("sin red")
            return fn(*a, **k)

        return envuelta

    monkeypatch.setattr(af.requests, "post", con_red(fb.post))
    monkeypatch.setattr(af.requests, "get", con_red(fb.get))
    return red


def test_intentar_al_arrancar_no_espera_sin_consola(monkeypatch):
    esperas = []
    monkeypatch.setattr(af.time, "sleep", esperas.append)

    def sin_red():
        raise af.requests.ConnectionError("sin red")

    assert af.intentar_al_arrancar(sin_red) == (None, False) and esperas == []
    assert af.intentar_al_arrancar(sin_red, 3) == (None, False) and esperas == [5, 10]  # consola: poco y sigue
    assert af.intentar_al_arrancar(lambda: "ok") == ("ok", True)
    with pytest.raises(af.SesionVencida):
        af.intentar_al_arrancar(lambda: (_ for _ in ()).throw(af.SesionVencida("x")))


def test_sin_red_al_arrancar_captura_a_la_cola_y_envia_al_volver(monkeypatch, tmp_path, config_tmp, cola):
    sin_consola(monkeypatch)
    monkeypatch.setattr(af, "PAUSE_FILE", tmp_path / "PAUSA")
    fb = FirebaseFalso()
    red = sin_red_hasta(monkeypatch, fb)
    cfg = {"apiKey": "k", "projectId": "p", "refreshToken": "bueno", "uid": "u1", "email": "ana@x.mx", "deviceId": DEVICE}
    af.save_config(cfg)
    s = af.Session(cfg)
    _, conectado = af.intentar_al_arrancar(s.token)  # como ejecutar() con pythonw: no espera
    assert conectado is False and not s.necesita_login
    a = af.Agent(s, cola, cfg, {})
    a.online = conectado
    a.ancla = T0
    e = Escena(a, monkeypatch)
    e.muestrear(7 * MIN)  # captura sin red ni parámetros
    a.flush()
    a.heartbeat()
    assert a.q.size() >= 1 and fb.escrituras == []
    red["hay"] = True
    a.flush()  # vuelve la red: confirma el usuario, lee exclusiones y envía
    assert a.usuario_verificado and a.params_cargados
    assert a.q.size() == 0 and len(fb.eventos()) >= 1


def test_arranco_sin_red_y_el_usuario_resulta_inactivo(monkeypatch, config_tmp, cola):
    """RF-CAP-08: lo capturado en esa corrida se descarta; lo de antes (usuario activo) se queda."""
    fb = FirebaseFalso()
    fb.usuarios["u1"]["active"] = False
    monkeypatch.setattr(af.requests, "post", fb.post)
    monkeypatch.setattr(af.requests, "get", fb.get)
    cfg = {"apiKey": "k", "projectId": "p", "refreshToken": "bueno", "uid": "u1", "deviceId": DEVICE}
    af.save_config(cfg)
    a = af.Agent(af.Session(cfg), cola, cfg, {})
    a.online = False
    monkeypatch.setattr(a, "sample", lambda now=None: None)
    cola.put("viejo", evento(createdAt=T0))  # de un día anterior
    cola.put("de-esta-corrida", evento(createdAt=int(time.time() * 1000) + 3_600_000))
    a.run()  # el hilo de sincronización conecta, ve al usuario inactivo y detiene el agente
    assert a.inactivo and [i for i, _ in cola.take()] == ["viejo"]


def test_run_con_usuario_inactivo_no_guarda_lo_abierto(monkeypatch, con_firebase):
    fb, _s, a = con_firebase
    fb.usuarios["u1"]["active"] = False
    monkeypatch.setattr(af, "ventana_activa", lambda: ("excel.exe", "x"))
    monkeypatch.setattr(af, "segundos_inactivo", lambda: 0.0)
    a.segment = {"kind": "WINDOW", "app": "excel.exe", "title": "x", "url": "", "start": T0, "excluded": False}
    a.run()  # load_params detecta al usuario inactivo y run() termina sin capturar
    assert a.segment is None and a.q.size() == 0
    assert fb.eventos() == [] and a.q.leer_abierto() is None


# ------------------------------------------------------------------ config.json
def test_config_viejo_en_texto_plano_se_lee_y_se_cifra(monkeypatch, config_tmp):
    win32crypt = pytest.importorskip("win32crypt")
    monkeypatch.setattr(af, "win32crypt", win32crypt)
    config_tmp.write_text(json.dumps({"apiKey": "k", "projectId": "p", "refreshToken": "secreto", "uid": "u1"}), encoding="utf-8")
    cfg = af.load_config()
    assert cfg["refreshToken"] == "secreto"
    texto = config_tmp.read_text(encoding="utf-8")
    assert "secreto" not in texto and "refreshTokenDpapi" in texto
    assert af.leer_config_guardada()["refreshToken"] == "secreto"
    assert af.leer_config_guardada()["uid"] == "u1"


def test_config_con_bom_y_sin_dpapi(monkeypatch, config_tmp):
    monkeypatch.setattr(af, "win32crypt", None)
    monkeypatch.setattr(af, "hay_dpapi", lambda: False)  # fuera de Windows (desarrollo)
    config_tmp.write_bytes(b"\xef\xbb\xbf" + json.dumps({"apiKey": "k", "projectId": "p", "refreshToken": "r"}).encode())
    cfg = af.load_config()
    assert cfg["refreshToken"] == "r" and cfg["deviceId"]
    af.actualizar_config({"refreshToken": "r2"})
    assert json.loads(config_tmp.read_text(encoding="utf-8"))["refreshToken"] == "r2"


def dpapi_falso(datos: bytes, proteger: bool) -> bytes:
    """Doble reversible de _dpapi_ctypes: «cifra» invirtiendo los bytes detrás de una marca."""
    if proteger:
        return b"DPAPI" + datos[::-1]
    assert datos.startswith(b"DPAPI"), "se quiso descifrar algo que no se cifró"
    return datos[5:][::-1]


def windows_sin_pywin32(monkeypatch, dpapi=dpapi_falso) -> None:
    """PRIV-14: Windows sin pywin32; el refreshToken se cifra con _dpapi_ctypes (aquí, un doble)."""
    monkeypatch.setattr(af, "win32crypt", None)
    monkeypatch.setattr(af, "hay_dpapi", lambda: True)
    monkeypatch.setattr(af, "_dpapi_ctypes", dpapi)


def test_config_con_token_cifrado_que_ya_no_abre_y_otro_en_texto_plano(monkeypatch, config_tmp):
    """Los dos campos a la vez (config editado a mano): no truena; se pide el login otra vez."""

    def no_abre(datos, proteger):
        if proteger:
            return dpapi_falso(datos, True)
        raise OSError("la clave de DPAPI ya no abre")

    windows_sin_pywin32(monkeypatch, dpapi=no_abre)
    crudo = {"apiKey": "k", "projectId": "p", "refreshTokenDpapi": "QUJD", "refreshToken": "plano", "uid": "u1"}
    config_tmp.write_text(json.dumps(crudo), encoding="utf-8")
    cfg = af.load_config()
    assert "refreshToken" not in cfg


def test_sin_pywin32_el_token_se_cifra_con_la_api_de_windows(monkeypatch, config_tmp):
    windows_sin_pywin32(monkeypatch)
    af.save_config({"apiKey": "k", "projectId": "p", "refreshToken": "secreto", "uid": "u1"})
    guardado = json.loads(config_tmp.read_text(encoding="utf-8"))
    assert "refreshToken" not in guardado
    assert base64.b64decode(guardado["refreshTokenDpapi"]) == b"DPAPI" + b"secreto"[::-1]
    assert af.leer_config_guardada()["refreshToken"] == "secreto"
    assert af.load_config()["refreshToken"] == "secreto"


def test_config_en_texto_plano_se_cifra_aunque_falte_pywin32(monkeypatch, config_tmp):
    windows_sin_pywin32(monkeypatch)
    config_tmp.write_text(json.dumps({"apiKey": "k", "projectId": "p", "refreshToken": "secreto"}), encoding="utf-8")
    assert af.load_config()["refreshToken"] == "secreto"
    guardado = json.loads(config_tmp.read_text(encoding="utf-8"))
    assert "refreshToken" not in guardado and guardado["refreshTokenDpapi"]
    assert af.leer_config_guardada()["refreshToken"] == "secreto"


def test_si_no_se_puede_cifrar_el_token_no_se_guarda_en_texto_plano(monkeypatch, config_tmp, capsys):
    def sin_dpapi(datos: bytes, proteger: bool) -> bytes:
        raise OSError("DPAPI no disponible")

    windows_sin_pywin32(monkeypatch, sin_dpapi)
    af.save_config({"apiKey": "k", "projectId": "p", "refreshToken": "secreto", "uid": "u1"})
    assert json.loads(config_tmp.read_text(encoding="utf-8")) == {"apiKey": "k", "projectId": "p", "uid": "u1"}
    assert "habrá que iniciar sesión otra vez" in capsys.readouterr().out


@pytest.mark.skipif(sys.platform != "win32", reason="DPAPI solo existe en Windows")
def test_dpapi_con_ctypes_ida_y_vuelta():
    datos = "token-de-sesión".encode("utf-8")
    cifrado = af._dpapi_ctypes(datos, True)
    assert cifrado != datos and datos not in cifrado
    assert af._dpapi_ctypes(cifrado, False) == datos


@pytest.mark.skipif(sys.platform != "win32", reason="DPAPI solo existe en Windows")
def test_lo_cifrado_con_ctypes_lo_abre_pywin32_y_al_reves():
    win32crypt = pytest.importorskip("win32crypt")
    datos = b"secreto"
    assert win32crypt.CryptUnprotectData(af._dpapi_ctypes(datos, True), None, None, None, 0)[1] == datos
    assert af._dpapi_ctypes(win32crypt.CryptProtectData(datos, "tt-agent", None, None, None, 0), False) == datos


def test_apikey_vacia_en_config_usa_el_env(monkeypatch, config_tmp):
    monkeypatch.setattr(af, "read_env_file", lambda: {"VITE_FIREBASE_API_KEY": "AIza-env", "VITE_FIREBASE_PROJECT_ID": "proy"})
    config_tmp.write_text(json.dumps({"apiKey": "", "projectId": ""}), encoding="utf-8")
    cfg = af.load_config()
    assert (cfg["apiKey"], cfg["projectId"]) == ("AIza-env", "proy")


def test_config_corrupto_no_tumba_la_lectura(config_tmp):
    config_tmp.write_text("{a medio escribir", encoding="utf-8")
    assert af.leer_config_guardada() == {}


# ------------------------------------------------------------------ receptor de la extensión
def puerto_libre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_solo_un_agente_por_equipo(monkeypatch):
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto_libre())
    primero = af.abrir_receptor()
    assert primero is not None
    try:
        assert af.abrir_receptor() is None
    finally:
        primero.server_close()


@pytest.mark.skipif(sys.platform != "win32", reason="mutex con nombre de Windows")
def test_una_instancia_por_mutex_y_no_por_el_puerto(monkeypatch):
    monkeypatch.setattr(af, "NOMBRE_MUTEX", rf"Local\TimeTrackerAgent-prueba-{os.getpid()}")
    assert af.agente_corriendo() is False
    primero = af.tomar_instancia()
    assert primero not in (None, True)
    try:
        assert af.tomar_instancia() is None  # un segundo agente no arranca
        assert af.agente_corriendo() is True
    finally:
        af.soltar_instancia(primero)
    assert af.agente_corriendo() is False


def test_puerto_ocupado_por_otro_programa_captura_sin_urls(monkeypatch, capsys):
    puerto = puerto_libre()
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto)
    with socket.socket() as otro:  # p. ej. AnkiConnect en el 8765
        otro.bind(("127.0.0.1", puerto))
        otro.listen()
        assert af.abrir_receptor_o_avisar() is None
    assert "lo está usando otro programa" in capsys.readouterr().out


def test_con_pythonw_el_ultimo_aviso_queda_en_pantalla_hasta_cerrarlo(monkeypatch):
    """El cuadro del motivo («usuario inactivo») ya no se cierra solo al terminar el proceso, y
    mientras sigue abierto el puerto y el mutex ya están libres para otro agente."""
    puerto = puerto_libre()
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto)
    monkeypatch.setattr(af, "NOMBRE_MUTEX", rf"Local\TimeTrackerAgent-prueba-aviso-{os.getpid()}")
    monkeypatch.setattr(af, "SIN_CONSOLA", True)
    cerrado = threading.Event()
    mostrados = []
    monkeypatch.setattr(af, "cuadro", lambda texto: (mostrados.append(texto), cerrado.wait(5)))
    instancia = af.tomar_instancia()
    receptor = af.abrir_receptor_o_avisar()
    assert instancia is not None and receptor is not None

    class BandejaFalsa:
        cerrada = False

        def cerrar(self):
            self.cerrada = True

    bandeja = BandejaFalsa()
    af.avisar("El agente deja de capturar: usuario inactivo (RF-CAP-08).")
    salida = threading.Thread(target=af.liberar_al_salir, args=(bandeja, receptor, instancia))
    salida.start()
    try:
        otro, limite = None, time.monotonic() + 5
        while otro is None and time.monotonic() < limite:  # shutdown() tarda hasta medio segundo
            otro = af.abrir_receptor() if af.agente_corriendo() is False else None
            time.sleep(0.05)
        assert otro is not None  # el puerto y el mutex ya están libres...
        otro.server_close()
        assert salida.is_alive()  # ...pero el proceso sigue esperando al colaborador
        assert bandeja.cerrada and mostrados == ["El agente deja de capturar: usuario inactivo (RF-CAP-08)."]
    finally:
        cerrado.set()
        salida.join(5)
    assert not salida.is_alive() and af._avisos_abiertos == []


def test_receptor_solo_acepta_extensiones(monkeypatch):
    puerto = puerto_libre()
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto)
    monkeypatch.setattr(af, "url_actual", "")
    servidor = af.abrir_receptor()
    hilo = threading.Thread(target=servidor.serve_forever, daemon=True)
    hilo.start()
    try:
        url = f"http://127.0.0.1:{puerto}"
        cuerpo = json.dumps({"url": "https://sat.gob.mx/"})
        r = requests.post(url, data=cuerpo, headers={"Origin": "chrome-extension://abcdef"}, timeout=10)
        assert r.status_code == 204 and af.url_actual == "https://sat.gob.mx/"
        r = requests.post(url, data=json.dumps({"url": "https://malo.com/"}), headers={"Origin": "https://malo.com"}, timeout=10)
        assert r.status_code == 403 and af.url_actual == "https://sat.gob.mx/"
        r = requests.post(url, data="no es json", headers={"Origin": "chrome-extension://abcdef"}, timeout=10)
        assert r.status_code == 400
        r = requests.post(url, data=json.dumps({"url": 5}), headers={"Origin": "chrome-extension://abcdef"}, timeout=10)
        assert r.status_code == 400 and af.url_actual == "https://sat.gob.mx/"
        r = requests.post(url, data="x" * (af.MAX_CUERPO + 1), headers={"Origin": "chrome-extension://abcdef"}, timeout=10)
        assert r.status_code == 413
        # Una URL completa que no pasó por la extensión se guarda sin query ni fragmento.
        cuerpo = json.dumps({"url": "https://portal.sat.gob.mx/factura?rfc=XAXX010101000#x"})
        r = requests.post(url, data=cuerpo, headers={"Origin": "chrome-extension://abcdef"}, timeout=10)
        assert r.status_code == 204 and af.url_actual == "https://portal.sat.gob.mx/factura"
    finally:
        servidor.shutdown()
        servidor.server_close()


def test_receptor_guarda_la_url_con_el_titulo_de_su_pestana(monkeypatch, pestanas):
    puerto = puerto_libre()
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto)
    monkeypatch.setattr(af, "url_actual", "")
    servidor = af.abrir_receptor()
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    origen = {"Origin": "chrome-extension://abcdef"}
    try:
        url = f"http://127.0.0.1:{puerto}"
        r = requests.post(url, data=json.dumps({"url": "https://sat.gob.mx/x?rfc=1", "title": "SAT"}), headers=origen, timeout=10)
        assert r.status_code == 204 and pestanas.url_para("SAT - Brave") == "https://sat.gob.mx/x"
        assert af.url_actual == ""  # la URL global queda solo para la extensión 1.1
        r = requests.post(url, data=json.dumps({"url": "https://a.mx/", "title": 5}), headers=origen, timeout=10)
        assert r.status_code == 400
        r = requests.post(url, data=json.dumps(["url"]), headers=origen, timeout=10)
        assert r.status_code == 400
    finally:
        servidor.shutdown()
        servidor.server_close()


def test_receptor_marca_las_pestanas_de_incognito_sin_guardar_su_url(monkeypatch, pestanas):
    puerto = puerto_libre()
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto)
    monkeypatch.setattr(af, "url_actual", "")
    servidor = af.abrir_receptor()
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    origen = {"Origin": "chrome-extension://abcdef"}
    try:
        url = f"http://127.0.0.1:{puerto}"
        cuerpo = {"url": "https://mibanco.com/cuentas", "title": "Mi banco", "incognito": True}
        r = requests.post(url, data=json.dumps(cuerpo), headers=origen, timeout=10)
        assert r.status_code == 204
        assert pestanas.es_privada("Mi banco - Brave") and pestanas.url_para("Mi banco - Brave") is None
        assert pestanas.reportes == [("mi banco", "", True)]  # la URL de incógnito no se guarda ni en memoria
        r = requests.post(url, data=json.dumps({**cuerpo, "incognito": "sí"}), headers=origen, timeout=10)
        assert r.status_code == 400
        r = requests.post(url, data=json.dumps({"url": "https://a.mx/", "incognito": True}), headers=origen, timeout=10)
        assert r.status_code == 204 and af.url_actual == ""  # 1.1 sin título: de incógnito no se toma la URL
        cuerpo = {"url": "https://sat.gob.mx/", "title": "SAT", "incognito": False}
        r = requests.post(url, data=json.dumps(cuerpo), headers=origen, timeout=10)
        assert r.status_code == 204 and pestanas.url_para("SAT - Brave") == "https://sat.gob.mx/"
    finally:
        servidor.shutdown()
        servidor.server_close()


def test_receptor_asocia_un_titulo_de_pestana_largo_con_su_ventana(monkeypatch, pestanas):
    """Con el título recortado a 1000, una ventana leída completa no coincidía con su pestaña."""
    puerto = puerto_libre()
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto)
    monkeypatch.setattr(af, "url_actual", "")
    servidor = af.abrir_receptor()
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    origen = {"Origin": "chrome-extension://abcdef"}
    try:
        url = f"http://127.0.0.1:{puerto}"
        titulo = ("Declaración anual 2026 " + "x" * 1500)[:1500]
        cuerpo = {"url": "https://sat.gob.mx/declaracion", "title": titulo}
        r = requests.post(url, data=json.dumps(cuerpo), headers=origen, timeout=10)
        assert r.status_code == 204
        assert pestanas.url_para(titulo + " - Brave") == "https://sat.gob.mx/declaracion"  # título completo
        assert pestanas.url_para((titulo + " - Brave")[:511]) == "https://sat.gob.mx/declaracion"  # GetWindowText
        cuerpo = {"url": "https://a.mx/", "title": "y" * (af.MAX_TITULO_PESTANA + 10)}
        r = requests.post(url, data=json.dumps(cuerpo), headers=origen, timeout=10)
        assert r.status_code == 204 and len(pestanas.reportes[-1][0]) == af.MAX_TITULO_PESTANA
    finally:
        servidor.shutdown()
        servidor.server_close()


def test_receptor_rechaza_sin_cortar_la_conexion(monkeypatch):
    """Responder 403 sin leer el cuerpo hacía que Windows cortara la conexión (error 10053)."""
    puerto = puerto_libre()
    monkeypatch.setattr(af, "PUERTO_EXTENSION", puerto)
    servidor = af.abrir_receptor()
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    try:
        cuerpo = json.dumps({"url": "https://malo.com/" + "a" * 8000})
        for _ in range(30):
            r = requests.post(f"http://127.0.0.1:{puerto}", data=cuerpo, headers={"Origin": "https://malo.com"}, timeout=10)
            assert r.status_code == 403
    finally:
        servidor.shutdown()
        servidor.server_close()


@pytest.mark.parametrize("entrada, esperado", [
    ("https://sat.gob.mx", "https://sat.gob.mx/"),
    ("https://Usuario:Clave@Portal.SAT.gob.mx:8443/a/b?token=1#f", "https://portal.sat.gob.mx:8443/a/b"),
    ("http://127.0.0.1:3000/app?x=1", "http://127.0.0.1:3000/app"),
    ("https://portal.ejemplo.gob.mx/app/inicio.do;jsessionid=0000AbCd:1a2b?x=1#y", "https://portal.ejemplo.gob.mx/app/inicio.do"),
    ("https://a.mx/uno;v=2/dos;sid=9/tres", "https://a.mx/uno/dos/tres"),
    ("chrome://settings/", "chrome:"),
    ("file:///C:/Clientes/ACME/balanza.xlsx", "file:"),
    ("", ""),
    ("no es url", ""),
    ("http://[::1", ""),
])
def test_limpiar_url(entrada, esperado):
    assert af.limpiar_url(entrada) == esperado


# ------------------------------------------------------------------ ruta del archivo (RF-CAP-09)
def office_falso(monkeypatch, nombre, ruta, error=None):
    import types

    def activo(prog):
        if error:
            raise error
        doc = types.SimpleNamespace(Name=nombre, FullName=ruta)
        return types.SimpleNamespace(ActiveWorkbook=doc, ActiveDocument=doc, ActivePresentation=doc)

    monkeypatch.setattr(af, "win32com", types.SimpleNamespace(client=types.SimpleNamespace(GetActiveObject=activo)))


def test_ruta_de_office_solo_si_es_el_documento_de_la_ventana(monkeypatch):
    ruta = r"C:\Clientes\ACME\Contabilidad\Balanza noviembre.xlsx"
    office_falso(monkeypatch, "Balanza noviembre.xlsx", ruta)
    assert RUTA_OFFICE("EXCEL.EXE", "Balanza noviembre.xlsx - Excel") == ruta
    assert RUTA_OFFICE("excel.exe", "Balanza noviembre - Excel") == ruta  # Windows oculta la extensión
    assert RUTA_OFFICE("EXCEL.EXE", "Nomina.xlsx - Excel") == ""  # otra instancia u otro libro
    assert RUTA_OFFICE("WINWORD.EXE", "Balanza noviembre.xlsx - Word") == ruta
    assert RUTA_OFFICE("notepad.exe", "Balanza noviembre.xlsx - Bloc de notas") == ""
    office_falso(monkeypatch, "Balanza.xlsx", "https://d.docs.live.net/abc123/Balanza.xlsx?web=1#x")
    assert RUTA_OFFICE("EXCEL.EXE", "Balanza.xlsx - Excel") == "https://d.docs.live.net/abc123/Balanza.xlsx"
    office_falso(monkeypatch, "", "", error=OSError("Office está ocupado"))
    assert RUTA_OFFICE("EXCEL.EXE", "Balanza.xlsx - Excel") == ""


def test_ruta_por_linea_de_comandos(monkeypatch, tmp_path):
    import types

    archivo = tmp_path / "Declaración ACME.pdf"
    archivo.write_text("")
    linea = ["AcroRd32.exe", "/n", f'"{archivo}"']
    monkeypatch.setattr(af.psutil, "Process", lambda pid: types.SimpleNamespace(cmdline=lambda: linea))
    assert RUTA_POR_LINEA_DE_COMANDOS(42, "Declaración ACME.pdf - Adobe Acrobat Reader") == str(archivo)
    assert RUTA_POR_LINEA_DE_COMANDOS(42, "Otro.pdf - Adobe Acrobat Reader") == ""
    assert RUTA_POR_LINEA_DE_COMANDOS(0, "Declaración ACME.pdf") == ""
    linea[2] = str(tmp_path / "no existe.pdf")
    assert RUTA_POR_LINEA_DE_COMANDOS(42, "no existe.pdf - Adobe Acrobat Reader") == ""


def test_buscador_de_rutas_no_detiene_el_muestreo():
    liberar = threading.Event()

    def lento(app, title, pid):
        liberar.wait(5)
        return r"C:\lento.xlsx"

    buscar = af.BuscadorRutas(lento, espera=0.2)
    t = time.monotonic()
    assert buscar("EXCEL.EXE", "x", 1) == ""  # Office colgado: se agota el tiempo
    assert buscar("EXCEL.EXE", "y", 1) == ""  # sigue atorado: ni siquiera se espera
    assert time.monotonic() - t < 1
    liberar.set()
    buscar.pendiente.result(timeout=5)
    buscar.buscar = lambda app, title, pid: rf"C:\{title}.xlsx"
    assert buscar("EXCEL.EXE", "Balanza", 1) == r"C:\Balanza.xlsx"


def test_el_evento_lleva_la_ruta_del_archivo(agente, monkeypatch):
    consultas = []

    def rutas(app, title, pid):
        consultas.append((app, title, pid))
        return r"C:\Clientes\ACME\Balanza.xlsx" if pid == 1234 else ""

    agente.rutas = rutas
    agente.params = {**agente.params, "excludedApps": ["whatsapp.exe"]}
    e = Escena(agente, monkeypatch, ventana=("EXCEL.EXE", "Balanza.xlsx - Excel", 1234))
    e.muestrear(7 * MIN)  # se corta a los 5 min: ambos trozos llevan la ruta
    e.ventana = ("WhatsApp.exe", "WhatsApp", 77)  # excluida: ni se busca su ruta
    e.muestrear(MIN)
    e.ventana = ("mstsc.exe", "Servidor - Conexión a Escritorio remoto", 88)  # SERVER: sin ruta
    e.muestrear(MIN)
    e.cerrar()
    eventos = e.eventos()
    excel = [d for d in eventos if d["app"] == "EXCEL.EXE"]
    assert len(excel) == 2 and all(d["path"] == r"C:\Clientes\ACME\Balanza.xlsx" for d in excel)
    assert [d["path"] for d in eventos if d["kind"] == "SERVER"] == [""]
    assert consultas == [("EXCEL.EXE", "Balanza.xlsx - Excel", 1234)]  # una vez por ventana, no por muestra


# ------------------------------------------------------------------ aviso al volver (RF-CAP-10)
def test_aviso_al_volver_de_la_inactividad(agente, monkeypatch):
    avisos = []
    agente.notificar = avisos.append
    e = Escena(agente, monkeypatch)
    e.muestrear(MIN)
    e.muestrear(12 * MIN, entrada=False)  # pasa por varios cortes de 5 min
    assert avisos == []
    e.muestrear(5 * SEG)
    assert len(avisos) == 1 and avisos[0].startswith("Estuviste inactivo 12 min (10:01–10:13).")
    assert "no es trabajo" in avisos[0] and "mantener" in avisos[0] and "registrar como actividad" in avisos[0]
    assert len(avisos[0]) <= 250  # cabe en el globo de Windows
    e.muestrear(MIN)
    assert len(avisos) == 1


def test_sin_aviso_si_el_idle_es_menor_al_umbral(agente, monkeypatch):
    """Un IDLE recortado por el ancla (arranque o fin de pausa) puede durar menos que el umbral."""
    avisos = []
    agente.notificar = avisos.append
    e = Escena(agente, monkeypatch)
    agente.ancla = T0 + 10 * MIN
    e.muestrear(10 * MIN + 30 * SEG, entrada=False)
    assert agente.segment["kind"] == "IDLE" and agente.segment["start"] == T0 + 10 * MIN
    e.muestrear(5 * SEG)
    assert avisos == []


# ------------------------------------------------------------------ bandeja del sistema (RF-CAP-06)
def test_estado_de_la_bandeja(agente):
    assert af.estado_agente(agente) == ("capturando", "capturando")
    agente.current = {**agente.current, "idle": True}
    assert af.estado_agente(agente) == ("capturando (inactivo)", "capturando")
    agente.online = False
    agente.q.put("x", evento())
    assert af.estado_agente(agente) == ("sin conexión, 1 en cola", "aviso")
    agente.paused = True
    assert af.estado_agente(agente) == ("en pausa privada", "pausa")
    agente.s.necesita_login = True
    assert af.estado_agente(agente) == ("sin sesión, guardando en la cola", "aviso")
    agente.inactivo = True
    assert af.estado_agente(agente) == ("detenido (usuario inactivo)", "detenido")


def test_la_bandeja_avisa_si_hay_eventos_rechazados(agente):
    for i in ("a", "b", "c"):
        agente.q.put(i, evento())
    agente.q.rechazar(["a", "b"], "Firestore respondió 403: PERMISSION_DENIED")
    aviso = "2 eventos rechazados por Firestore (ver agente.log)"
    assert af.estado_agente(agente) == (f"capturando; {aviso}", "aviso")
    agente.current = {**agente.current, "idle": True}
    assert af.estado_agente(agente) == (f"capturando (inactivo); {aviso}", "aviso")
    agente.online = False  # los demás estados conservan su prioridad
    assert af.estado_agente(agente) == ("sin conexión, 1 en cola", "aviso")
    agente.online, agente.paused = True, True
    assert af.estado_agente(agente) == ("en pausa privada", "pausa")
    agente.paused = False
    agente.q.purgar_apartados(dias=0)  # a los 7 días se borran y el ícono vuelve a verde
    assert af.estado_agente(agente) == ("capturando (inactivo)", "capturando")


def test_url_de_la_bandeja_web(monkeypatch):
    monkeypatch.delenv("FIRESTORE_EMULATOR_HOST", raising=False)
    assert af.url_bandeja_web({"projectId": "siscount"}, {"role": "OPERATOR"}) == "https://siscount.web.app/operator/inbox"
    assert af.url_bandeja_web({"projectId": "siscount"}, {"role": "SUPERVISOR"}).endswith("/supervisor/inbox")
    assert af.url_bandeja_web({"projectId": "siscount"}, {"role": "SUPERUSER"}).endswith("/admin/inbox")
    assert af.url_bandeja_web({"webUrl": "https://tt.ejemplo.mx/", "projectId": "x"}, {"role": "ADMIN"}) == "https://tt.ejemplo.mx/admin/inbox"
    assert af.url_bandeja_web({}, {}) == ""
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8080")
    assert af.url_bandeja_web({"projectId": "demo"}, {"role": "OPERATOR"}) == "http://localhost:5173/operator/inbox"


def test_iniciar_sesion_desde_la_bandeja_abre_consola(monkeypatch, tmp_path):
    (tmp_path / "pythonw.exe").write_text("")
    (tmp_path / "python.exe").write_text("")
    monkeypatch.setattr(af.sys, "executable", str(tmp_path / "pythonw.exe"))
    exe, script, *resto = af.comando_login()
    assert Path(exe).name == "python.exe" and Path(script).name == "agente_firestore.py"
    assert resto == ["--login", "--pausar"]


class IconoFalso:
    def __init__(self, nombre, icono, titulo, menu=None):
        self.icon, self.title, self.menu = icono, titulo, menu
        self.visible = False
        self.avisos: list[tuple[str, str]] = []
        self.detenido = threading.Event()

    def run(self, setup=None):
        setup(self)  # pystray llama a setup en otro hilo; aquí basta con correrlo
        self.detenido.wait(5)

    def stop(self):
        self.detenido.set()

    def update_menu(self):
        pass

    def notify(self, mensaje, titulo=None):
        self.avisos.append((mensaje, titulo))


class ItemFalso:
    def __init__(self, text, action, checked=None, radio=False, default=False, visible=True, enabled=True):
        self.text, self.action, self.checked, self.visible, self.enabled = text, action, checked, visible, enabled


def pystray_falso(monkeypatch):
    import types

    pystray = types.SimpleNamespace(Icon=IconoFalso, MenuItem=ItemFalso, Menu=lambda *items: list(items))
    pystray.Menu.SEPARATOR = None
    imagen = types.SimpleNamespace(new=lambda *a: types.SimpleNamespace())
    dibujo = types.SimpleNamespace(Draw=lambda img: types.SimpleNamespace(ellipse=lambda *a, **k: None))
    monkeypatch.setitem(sys.modules, "pystray", pystray)
    monkeypatch.setitem(sys.modules, "PIL", types.SimpleNamespace(Image=imagen, ImageDraw=dibujo))


def test_bandeja_pausa_avisa_y_sale(agente, monkeypatch):
    pystray_falso(monkeypatch)
    bandeja = af.Bandeja(agente)
    assert bandeja.iniciar()
    icono = bandeja.icon
    items = {i.text if isinstance(i.text, str) else "estado": i for i in icono.menu if i}
    for _ in range(50):
        if icono.visible and icono.title == "Time Tracker: capturando":
            break
        time.sleep(0.05)
    assert icono.visible and icono.title == "Time Tracker: capturando"
    assert items["estado"].text(None) == "Time Tracker: capturando" and items["estado"].enabled is False
    items["Pausa privada"].action(icono, None)
    assert agente.tray_pause and items["Pausa privada"].checked(None)
    assert not items["Iniciar sesión…"].visible(None)
    agente.notificar("Estuviste inactivo")
    assert icono.avisos == [("Estuviste inactivo", "Time Tracker")]
    items["Salir"].action(icono, None)
    assert agente.detener.is_set()
    bandeja.cerrar()
    assert not bandeja.hilo.is_alive()


def test_sin_pystray_no_hay_bandeja_y_los_avisos_van_a_la_consola(agente, monkeypatch, capsys):
    monkeypatch.setitem(sys.modules, "pystray", None)
    assert af.Bandeja(agente).iniciar() is False
    agente.notificar("hola")
    assert "hola" in capsys.readouterr().out
