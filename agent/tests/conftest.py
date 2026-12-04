"""Las pruebas nunca tocan la configuración real del agente.

Antes de importar el módulo se apunta APPDATA a una carpeta temporal y se quitan las
variables de los emuladores; cada prueba además usa sus propias rutas (tmp_path).
"""
import os
import sys
import tempfile
from pathlib import Path

os.environ["APPDATA"] = tempfile.mkdtemp(prefix="tt-agent-pruebas-")
for variable in ("FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST", "GCLOUD_PROJECT"):
    os.environ.pop(variable, None)

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
