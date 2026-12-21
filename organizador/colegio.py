"""ColegioFinanzas OS — backend.

Guarda los movimientos del colegio, valida en el servidor los PIN, permisos y topes del
personal, y reenvía cada movimiento al Excel / Google Sheets configurado. Así la Mini-App
del personal nunca recibe las finanzas globales ni el enlace del Excel.
"""

from __future__ import annotations

import hmac
import ipaddress
import json
import os
import base64
import random
import secrets
import socket
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import date, datetime, timedelta
from functools import wraps
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from flask import Blueprint, jsonify, request, session

from . import colegio_excel, colegio_sheets
from .config import cargar_config

bp = Blueprint("colegio", __name__, url_prefix="/api/colegio")
ZONA = ZoneInfo("America/Lima")
ARCHIVO = cargar_config().carpeta_datos / "colegio.json"
TOKEN_SHEETS = cargar_config().carpeta_datos / "colegio_google_token.json"
_candado = threading.RLock()

CATEGORIAS = {
    "ingreso": ["Pensiones", "Matrículas", "Venta de Uniformes/Libros", "Certificados/Trámites", "Eventos/Otros"],
    "gasto": ["Planilla Docente/Administrativa", "Mantenimiento e Infraestructura",
              "Servicios Básicos (Luz/Agua/Internet)", "Materiales Educativos", "Caja Chica/Otros"],
}
METODOS = ["BCP", "Efectivo", "Yape / Plin", "BBVA", "Transferencia Bancaria", "Tarjeta"]
PERMISOS = ["ambos", "ingresos", "gastos"]
COLUMNAS = ["id", "fecha", "hora", "semana", "mes", "tipo", "categoria", "concepto", "monto", "metodoPago", "registradoPor",
            "alumno", "grado", "meses", "docente"]
MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"]
# Lo que se puede pagar de cada alumno: la matrícula y las pensiones de marzo a diciembre
MESES_PAGO = ["Matrícula"] + MESES[2:]
# Matrícula del año siguiente: se anota en INGRESOS y el cuadro «MATRÍCULA 2027» de cada grado se llena solo con fórmula
MATRICULA_NUEVA = "Matrícula 2027"
TIPOS_MATRICULA = {"renueva": "RENUEVA", "nuevo": "NUEVO"}
MESES_PLANILLA = MESES[2:]               # meses de la planilla de docentes
SCRIPT_DOCENTES = 3                      # versión del script que ya sabe anotar en la planilla


# ---------------------------------------------------------------- almacenamiento


def _id() -> str:
    return uuid.uuid4().hex[:10]


def _sello(momento: datetime) -> dict:
    return {
        "fecha": momento.strftime("%Y-%m-%d"),
        "hora": momento.strftime("%H:%M:%S"),
        "semana": momento.isocalendar().week,
        "mes": MESES[momento.month - 1],
    }


def _ejemplo() -> dict:
    """Movimientos realistas de un colegio pequeño, de enero a hoy, para ver los gráficos poblados."""
    azar = random.Random(2026)
    hoy = datetime.now(ZONA).date()
    usuarios = [
        {"id": _id(), "nombre": "Ana", "cargo": "Secretaría", "pin": "1111", "permiso": "ambos", "tope": 2000, "activo": True, "demo": True},
        {"id": _id(), "nombre": "Carlos", "cargo": "Tesorería", "pin": "2222", "permiso": "ambos", "tope": 20000, "activo": True, "demo": True},
        {"id": _id(), "nombre": "Rosa", "cargo": "Caja", "pin": "3333", "permiso": "ingresos", "tope": 1000, "activo": True, "demo": True},
    ]
    grados = ["Inicial 5 años", "1.º primaria", "2.º primaria", "3.º primaria", "4.º primaria", "5.º primaria",
              "6.º primaria", "1.º secundaria", "2.º secundaria", "3.º secundaria"]
    tx = []

    def poner(dia, tipo, categoria, concepto, monto, metodo, quien=None, hora=None):
        u = quien or azar.choice(usuarios[:2] if tipo == "gasto" else usuarios)
        momento = datetime(dia.year, dia.month, dia.day, hora or azar.randint(8, 16), azar.randint(0, 59), azar.randint(0, 59), tzinfo=ZONA)
        tx.append({"id": _id(), **_sello(momento), "tipo": tipo, "categoria": categoria, "concepto": concepto,
                   "monto": round(monto, 2), "metodoPago": metodo, "nOperacion": f"B001-{len(tx) + 1:05d}",
                   "registradoPor": f"{u['cargo']} - {u['nombre']}", "userId": u["id"], "sync": "ejemplo", "demo": True})

    def metodo_ingreso():
        return azar.choices(METODOS, weights=[30, 25, 25, 5, 10, 5])[0]

    dia = date(hoy.year, 1, 5)
    while dia <= hoy:
        if dia.weekday() < 5:
            mes = MESES[dia.month - 1].lower()
            for _ in range(azar.choices([1, 2, 3], weights=[45, 40, 15])[0] if dia.month >= 3 else azar.randint(0, 1)):
                poner(dia, "ingreso", "Pensiones", f"Pensión {mes} – {azar.choice(grados)} (cód. A-{azar.randint(100, 399)})",
                      azar.choice([380, 380, 420, 420, 450]), metodo_ingreso())
            if dia.month <= 3 and azar.random() < .55:
                poner(dia, "ingreso", "Matrículas", f"Matrícula {hoy.year} – {azar.choice(grados)}", 300, metodo_ingreso())
            if dia.month in (2, 3, 4) and azar.random() < .3:
                poner(dia, "ingreso", "Venta de Uniformes/Libros", azar.choice(["Uniforme completo", "Buzo deportivo", "Pack de libros"]),
                      azar.choice([85, 120, 160, 210]), metodo_ingreso())
            if azar.random() < .12:
                poner(dia, "ingreso", "Certificados/Trámites", azar.choice(["Certificado de estudios", "Constancia de matrícula", "Duplicado de libreta"]),
                      azar.choice([25, 30, 50]), "Efectivo", usuarios[0])
            if azar.random() < .04:
                poner(dia, "ingreso", "Eventos/Otros", azar.choice(["Kermés – venta de tickets", "Alquiler de cafetín", "Taller de verano"]),
                      azar.choice([180, 350, 600]), metodo_ingreso())
            if azar.random() < .2:
                poner(dia, "gasto", "Caja Chica/Otros", azar.choice(["Movilidad", "Útiles de limpieza", "Fotocopias", "Agua de mesa"]),
                      azar.choice([18, 25, 40, 65, 90]), "Efectivo", usuarios[0])
            if azar.random() < .09:
                poner(dia, "gasto", "Materiales Educativos", azar.choice(["Plumones y papelógrafos", "Material de laboratorio", "Libros de biblioteca"]),
                      azar.choice([120, 180, 260, 340]), azar.choice(["Efectivo", "Transferencia Bancaria"]), usuarios[1])
            if azar.random() < .07:
                poner(dia, "gasto", "Mantenimiento e Infraestructura", azar.choice(["Gasfitería baños", "Pintura de aulas", "Reparación de carpetas", "Mantenimiento de cómputo"]),
                      azar.choice([150, 280, 450, 800]), azar.choice(["Efectivo", "Yape / Plin", "Transferencia Bancaria"]), usuarios[1])
            if dia.day in (9, 10, 11) and not any(t["fecha"][:7] == dia.strftime("%Y-%m") and "Luz" in t["concepto"] for t in tx):
                poner(dia, "gasto", "Servicios Básicos (Luz/Agua/Internet)", "Luz del Sur – recibo mensual", azar.randint(290, 360), "Transferencia Bancaria", usuarios[1])
                poner(dia, "gasto", "Servicios Básicos (Luz/Agua/Internet)", "Sedapal – recibo mensual", azar.randint(140, 190), "Transferencia Bancaria", usuarios[1])
                poner(dia, "gasto", "Servicios Básicos (Luz/Agua/Internet)", "Internet fibra 200 Mbps", 159.9, "Tarjeta", usuarios[1])
            if dia.day in (28, 29, 30) and not any(t["fecha"][:7] == dia.strftime("%Y-%m") and "Planilla docente" in t["concepto"] for t in tx):
                poner(dia, "gasto", "Planilla Docente/Administrativa", f"Planilla docente – {mes}", azar.randint(7600, 8200), "Transferencia Bancaria", usuarios[1])
                poner(dia, "gasto", "Planilla Docente/Administrativa", f"Planilla administrativa – {mes}", azar.randint(2300, 2600), "Transferencia Bancaria", usuarios[1])
        dia += timedelta(days=1)
    tx.sort(key=lambda t: (t["fecha"], t["hora"]))
    return {"config": {"adminPin": "0000", "webhook": "", "metaMensual": 16000, "colegio": "Mi Colegio"},
            "usuarios": usuarios, "tx": tx, "demo": True}


def _cargar() -> dict:
    with _candado:
        if ARCHIVO.exists():
            datos = json.loads(ARCHIVO.read_text(encoding="utf-8"))
            if not datos["config"].get("balanceInicial"):
                # Primera vez: la pestaña Balance queda permitida para Dirección (PAULO) y el gerente (JAIME).
                for u in datos["usuarios"]:
                    if u["nombre"].strip().upper() in ("PAULO", "JAIME"):
                        u["verBalance"] = True
                datos["config"]["balanceInicial"] = True
                _guardar(datos)
            return datos
        datos = _ejemplo()
        _guardar(datos)
        return datos


def _guardar(datos: dict) -> None:
    with _candado:
        ARCHIVO.parent.mkdir(parents=True, exist_ok=True)
        temporal = ARCHIVO.with_suffix(".tmp")
        temporal.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
        temporal.replace(ARCHIVO)


# ---------------------------------------------------------------- seguridad

_intentos: dict[str, list] = {}          # ip -> [fallos, bloqueado_hasta]


def _bloqueado(clave: str) -> int:
    fallos, hasta = _intentos.get(clave, [0, 0])
    return max(0, int(hasta - time.time()))


def _fallo(clave: str) -> None:
    fallos, _ = _intentos.get(clave, [0, 0])
    fallos += 1
    _intentos[clave] = [fallos, time.time() + (60 * min(15, 2 ** (fallos - 5)) if fallos >= 5 else 0)]


def _ip() -> str:
    return request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip()


def admin(f):
    @wraps(f)
    def envoltura(*a, **kw):
        if not session.get("cf_admin"):
            return jsonify(error="Ingresa el PIN de Dirección."), 401
        return f(*a, **kw)
    return envoltura


def _usuario_activo(datos: dict):
    """El usuario de la sesión de la Mini-App, solo si sigue autorizado (se revisa en cada petición)."""
    u = next((x for x in datos["usuarios"] if x["id"] == session.get("cf_user")), None)
    return u if u and u.get("activo") else None


def _publico(u: dict) -> dict:
    return {"id": u["id"], "nombre": u["nombre"], "cargo": u["cargo"], "permiso": u["permiso"], "tope": u["tope"],
            "verBalance": bool(u.get("verBalance"))}


# ---------------------------------------------------------------- envío a Excel / Sheets


def _url_segura(url: str) -> str | None:
    """Solo https hacia servidores públicos (evita que el enlace apunte a la red interna)."""
    p = urlparse(url)
    if p.scheme != "https" or not p.hostname:
        return "El enlace debe empezar con https://"
    try:
        for info in socket.getaddrinfo(p.hostname, 443):
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                return "Ese enlace no apunta a un servicio público."
    except socket.gaierror:
        return "No encontré ese servidor. Revisa el enlace."
    return None


def _fila(tx: dict, accion: str) -> dict:
    fila = {c: tx.get(c, "") for c in COLUMNAS}
    fila.update(accion=accion, nOperacion=tx.get("nOperacion", ""), meses=", ".join(tx.get("meses") or []))
    return fila


def _clave_script() -> str:
    """Clave secreta que el script de Google exige en cada pedido: sin ella, nadie más puede escribir."""
    with _candado:
        datos = _cargar()
        if not datos["config"].get("claveScript"):
            datos["config"]["claveScript"] = secrets.token_urlsafe(24)
            _guardar(datos)
        return datos["config"]["claveScript"]


def _pedir(url: str, cuerpo: dict, limite: int = 4000, espera: int = 30) -> tuple[bool, dict | str]:
    """POST con la clave del script. Devuelve (ok, respuesta JSON) o (False, mensaje de error)."""
    problema = _url_segura(url)
    if problema:
        return False, problema
    cuerpo = {**cuerpo, "clave": _clave_script()}
    pedido = urllib.request.Request(url, data=json.dumps(cuerpo, ensure_ascii=False).encode("utf-8"),
                                    headers={"Content-Type": "application/json", "User-Agent": "ColegioFinanzasOS/1.0"}, method="POST")
    try:
        with urllib.request.urlopen(pedido, timeout=espera) as r:
            texto = r.read(limite).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return False, f"La hoja respondió con error {e.code}"
    except Exception as e:  # red, tiempo de espera, certificado…
        return False, f"No se pudo conectar: {type(e).__name__}"
    if "<html" in texto.lower() and "accounts.google" in texto.lower():
        return False, "Google pide iniciar sesión: publica el script con acceso «Cualquier usuario»."
    try:
        respuesta = json.loads(texto)
    except ValueError:
        return True, {}
    if not isinstance(respuesta, dict):
        return True, {}
    if respuesta.get("ok") is False:
        return False, str(respuesta.get("error") or "La hoja rechazó el registro.")[:300]
    return True, respuesta


def _enviar(url: str, cuerpo: dict) -> tuple[bool, str]:
    ok, r = _pedir(url, cuerpo)
    if not ok:
        return False, r
    return True, str(r.get("mensaje") or "Recibido por la hoja")[:300]


def _descargar_por_script(url: str) -> bytes:
    """Baja el libro a través del script (sirve aunque el archivo no esté compartido con nadie)."""
    ok, r = _pedir(url, {"accion": "leer"}, limite=40 * 1024 * 1024, espera=120)
    if not ok:
        raise colegio_excel.ErrorExcel(f"El script no entregó el libro: {r}")
    try:
        contenido = base64.b64decode(r.get("xlsx", ""))
    except ValueError:
        contenido = b""
    if not contenido.startswith(b"PK"):
        raise colegio_excel.ErrorExcel("El script no entregó el libro. Actualiza el código del script con el del panel.")
    return contenido


def _libro_id(datos: dict) -> str | None:
    m = colegio_excel._GOOGLE_ID.search(_enlace_excel(datos) or "")
    return m.group(1) if m else None


def _hay_destino(datos: dict) -> bool:
    """¿Hay a dónde enviar? Conexión directa con Google (preferida) o enlace de Apps Script / Power Automate."""
    return bool((TOKEN_SHEETS.exists() and _libro_id(datos)) or datos["config"].get("webhook"))


_escribiendo = threading.Lock()          # un registro a la vez: evita que dos caigan en la misma fila


def _para_hoja(tx: dict) -> dict:
    """Ajusta el registro a lo que entienden los scripts ya instalados."""
    if tx.get("matricula"):
        # Solo va la fila de INGRESOS (alumno, grado y «MATRÍCULA 2027 - NUEVO»); el cuadro del grado la toma con su fórmula.
        # Se manda sin «alumno» para que el script no busque una casilla de mes en la tabla del 2026.
        return {**tx, "concepto": tx["alumno"], "alumno": "", "meses": [f"{MATRICULA_NUEVA} - {TIPOS_MATRICULA[tx['matricula']]}"]}
    return _como_gasto(tx)


def _como_gasto(tx: dict) -> dict:
    """Un pago a docente se escribe como cualquier gasto (concepto + monto) en GASTOS 2026: la hoja lo lleva sola
    a EGRESOS FIJOS. Así también sirven los scripts ya instalados, que no conocen este cambio."""
    if tx.get("tipo") == "gasto" and tx.get("docente"):
        return {**tx, "docente": "", "meses": []}
    return tx


def _enviar_registro(datos: dict, tx: dict, accion: str) -> tuple[bool, str, list | None]:
    """Escribe el registro en el libro. Devuelve (ok, mensaje, cambios en la hoja del grado o None)."""
    libro = _libro_id(datos)
    if TOKEN_SHEETS.exists() and libro:
        creds = colegio_sheets.credenciales(TOKEN_SHEETS)
        if creds is None:
            return False, "La conexión con Google venció: vuelve a pulsar «Conectar con Google».", None
        try:
            with _escribiendo:
                mensaje, cambios = colegio_sheets.escribir(creds, libro, _para_hoja(tx), accion)
            return True, mensaje, cambios
        except colegio_sheets.ErrorHoja as e:
            return False, str(e), None
        except Exception as e:                   # red o error inesperado de Google: se reintenta
            return False, f"No se pudo escribir en la hoja ({type(e).__name__}).", None
    url = datos["config"].get("webhook", "")
    if not url:
        return False, "Sin conexión con la hoja.", None
    ok, mensaje = _enviar(url, _fila(_para_hoja(tx), accion))
    return ok, mensaje, None


def _sincronizar(tx_id: str, accion: str = "crear", intentos: int = 3) -> None:
    """Envía un movimiento con reintentos (0 s, 3 s, 9 s) y deja anotado el resultado."""
    for n in range(intentos):
        datos = _cargar()
        tx = next((t for t in datos["tx"] if t["id"] == tx_id), None)
        if not _hay_destino(datos) or tx is None:
            return
        ok, mensaje, cambios = _enviar_registro(datos, tx, accion)
        with _candado:
            datos = _cargar()
            actual = next((t for t in datos["tx"] if t["id"] == tx_id), None)
            if actual is None:
                return
            actual["sync"], actual["syncMsg"] = ("ok" if ok else "error"), mensaje
            actual["syncAccion"] = accion
            if ok and cambios is not None:
                actual["cambiosHoja"] = cambios
            if ok:
                actual["enviado"] = time.time()
            _guardar(datos)
        if ok:
            return
        time.sleep(3 * 3 ** n)


def _en_segundo_plano(tx_id: str, accion: str) -> None:
    threading.Thread(target=_sincronizar, args=(tx_id, accion), daemon=True).start()


# ---------------------------------------------------------------- lectura del libro (Google Sheets u OneDrive)

_leyendo = threading.Lock()
REFRESCO = 15 * 60                       # segundos entre lecturas automáticas


def _enlace_excel(datos: dict) -> str:
    c = datos["config"]
    return c["excelLink"] if "excelLink" in c else os.environ.get("COLEGIO_EXCEL_LINK", "").strip()


def _importar_excel(enlace: str | None = None) -> dict:
    """Lee el libro y reemplaza los movimientos que vinieron de él. Devuelve el resumen."""
    with _leyendo:
        enlace = enlace if enlace is not None else _enlace_excel(_cargar())
        ahora = datetime.now(ZONA)
        alumnos = docentes = None
        try:
            datos_ahora = _cargar()
            script = datos_ahora["config"].get("webhook", "") if datos_ahora["config"].get("scriptVersion", 0) >= 2 else ""
            contenido = _descargar_por_script(script) if script else colegio_excel.descargar(enlace)
            try:
                docentes = colegio_excel.leer_docentes(contenido)
            except Exception:
                docentes = None
            filas, info = colegio_excel.leer(contenido)
            info.update(ok=True, cuando=ahora.strftime("%Y-%m-%d %H:%M"))
            try:
                alumnos = colegio_excel.leer_alumnos(contenido)
            except Exception:                         # la lista de alumnos es un extra: no tumba la lectura
                alumnos = None
        except colegio_excel.ErrorExcel as e:
            filas, info = None, {"ok": False, "error": str(e), "cuando": ahora.strftime("%Y-%m-%d %H:%M")}
        except Exception as e:                        # nunca dejar la lectura a medias sin avisar
            print(f"[colegio] no se pudo leer el libro: {e!r}", flush=True)
            filas, info = None, {"ok": False, "error": f"No se pudo leer el libro: {e}", "cuando": ahora.strftime("%Y-%m-%d %H:%M")}
        if filas is None:
            print(f"[colegio] lectura del libro fallida: {info.get('error')}", flush=True)
        with _candado:
            datos = _cargar()
            if docentes:
                datos["config"]["docentes"] = docentes
            if filas is not None:
                # Con datos reales del colegio ya no deben sumarse los movimientos de ejemplo
                datos["tx"] = [t for t in datos["tx"] if t.get("origen") != "excel" and not t.get("demo")] + filas
                datos["config"]["excelLink"] = enlace
                datos["config"]["excelInfo"] = info
                if alumnos:
                    datos["config"]["grados"] = alumnos
            else:
                anterior = datos["config"].get("excelInfo") or {}
                datos["config"]["excelInfo"] = {**anterior, "ok": False, "error": info["error"], "intento": info["cuando"]}
            datos["config"]["excelIntento"] = time.time()
            _guardar(datos)
        return info


def _refrescar_si_toca(datos: dict) -> None:
    """Vuelve a leer el Excel en segundo plano si la última lectura ya es vieja."""
    if _enlace_excel(datos) and time.time() - datos["config"].get("excelIntento", 0) > REFRESCO and not _leyendo.locked():
        threading.Thread(target=_importar_excel, daemon=True).start()


# ---------------------------------------------------------------- validación de movimientos


def _validar(d: dict, base: dict | None = None) -> tuple[dict | None, str | None]:
    base = base or {}
    valor = lambda k, defecto="": d.get(k, base.get(k, defecto))  # noqa: E731
    tipo = str(valor("tipo")).lower()
    if tipo not in CATEGORIAS:
        return None, "Elige si es ingreso o gasto."
    metodo = str(valor("metodoPago", "Efectivo") or "Efectivo")
    if metodo not in METODOS:
        return None, "Elige el método de pago."
    try:
        monto = round(float(valor("monto", 0)), 2)
    except (TypeError, ValueError):
        return None, "El monto no es válido."
    if not 0 < monto <= 1_000_000:
        return None, "Escribe un monto mayor que cero."
    concepto = " ".join(str(valor("concepto")).split())[:120]
    campos = {"tipo": tipo, "metodoPago": metodo, "monto": monto, "concepto": concepto,
              "nOperacion": str(valor("nOperacion")).strip()[:40], "alumno": "", "grado": "", "meses": [], "docente": "", "matricula": ""}
    if tipo == "ingreso":
        alumno = " ".join(str(valor("alumno")).split())[:80]
        grado = str(valor("grado"))[:40]
        meses = [m for m in MESES_PAGO if m in (valor("meses", []) or [])]
        # Pago «por identificar»: entró el dinero pero aún no se sabe de qué alumno es; luego se le asigna
        por_identificar = bool(valor("porIdentificar", False)) and not alumno
        if por_identificar:
            nota = " ".join(str(valor("nota")).split())[:80]
            campos.update(porIdentificar=True, nota=nota,
                          concepto=("POR IDENTIFICAR" + (f" · {nota}" if nota else ""))[:120])
            categoria = str(valor("categoria"))
            campos["categoria"] = (categoria if categoria in CATEGORIAS["ingreso"] else "Pensiones")[:60]
            return campos, None
        campos["porIdentificar"] = False
        matricula = str(valor("matricula") or "")
        if matricula:
            if matricula not in TIPOS_MATRICULA:
                return None, "Elige si renueva o es alumno nuevo."
            if not grado:
                return None, "Elige el grado."
            if len(alumno) < 3:
                return None, "Escribe el nombre del alumno nuevo." if matricula == "nuevo" else "Elige al alumno."
            campos.update(alumno=alumno, grado=grado, meses=[MATRICULA_NUEVA], matricula=matricula, categoria="Matrículas",
                          concepto=f"{alumno} · {grado.strip()} · {MATRICULA_NUEVA} ({matricula})"[:120])
            return campos, None
        if alumno or grado or meses:
            if not grado:
                return None, "Elige el grado."
            if not alumno:
                return None, "Elige al alumno."
            if not meses:
                return None, "Elige el mes (o la matrícula) que se pagó."
        campos.update(alumno=alumno, grado=grado, meses=meses)
        if not concepto and alumno:
            campos["concepto"] = f"{alumno} · {grado.strip()} · {', '.join(meses)}"[:120]
        categoria = str(valor("categoria"))
        if categoria not in CATEGORIAS["ingreso"]:
            categoria = "Matrículas" if meses == ["Matrícula"] else "Pensiones"
    elif " ".join(str(valor("docente")).split()):
        # Pago a un docente: se anota en GASTOS 2026 con su nombre y el mes trabajado («MIS MONICA noviembre»);
        # la hoja lo suma sola en su casilla de EGRESOS FIJOS y en el dashboard de egresos.
        docente = " ".join(str(valor("docente")).split())[:60]
        meses = [m for m in MESES_PLANILLA if m in (valor("meses", []) or [])]
        if len(meses) != 1:
            return None, "Elige el mes trabajado (uno por pago)."
        ficha = next((x for x in _cargar()["config"].get("docentes", []) if x.get("nombre") == docente), {})
        nombre_hoja = ficha.get("concepto") or docente
        campos.update(docente=docente, meses=meses, concepto=f"{nombre_hoja} {meses[0].lower()}"[:120])
        categoria = colegio_excel.CAT_PLANILLA
    else:
        if not concepto:
            return None, "Escribe en qué se gastó (por ejemplo: almuerzo, pago Jaime, luz)."
        categoria = str(valor("categoria"))
        if not categoria or "categoria" not in d:
            categoria = colegio_excel.categoria_gasto(concepto)
    campos["categoria"] = categoria[:60]
    return campos, None


def _fecha_elegida(texto) -> datetime | None:
    """Fecha que eligió la persona (hoy o hasta 60 días atrás), con la hora actual."""
    ahora = datetime.now(ZONA)
    if not texto:
        return ahora
    try:
        dia = datetime.strptime(str(texto), "%Y-%m-%d").date()
    except ValueError:
        return None
    if (dia - ahora.date()).days > 1 or (ahora.date() - dia).days > 60:
        return None
    dia = min(dia, ahora.date())          # un celular con otra zona horaria puede ir un día adelantado
    return ahora.replace(year=dia.year, month=dia.month, day=dia.day)


# ================================================================ Mini-App (personal)


@bp.get("/ping")
def ping():
    datos = _cargar()
    _refrescar_si_toca(datos)
    info = datos["config"].get("excelInfo")
    lectura = "sin_enlace" if not _enlace_excel(datos) else "pendiente" if not info else "ok" if info.get("ok") else "error"
    return jsonify(ok=True, admin=bool(session.get("cf_admin")), excel=lectura)


@bp.get("/caja/perfiles")
def caja_perfiles():
    datos = _cargar()
    return jsonify(perfiles=[{"id": u["id"], "nombre": u["nombre"], "cargo": u["cargo"]} for u in datos["usuarios"] if u.get("activo")],
                   colegio=datos["config"].get("colegio", ""), categorias=CATEGORIAS, metodos=METODOS, mesesPago=MESES_PAGO)


@bp.get("/caja/alumnos")
def caja_alumnos():
    """Grados y alumnos leídos del libro, para elegir a quién corresponde un pago."""
    datos = _cargar()
    if _usuario_activo(datos) is None and not session.get("cf_admin"):
        return jsonify(error="Ingresa tu PIN."), 401
    if not datos["config"].get("docentes") and (_enlace_excel(datos) or datos["config"].get("webhook")) and not _leyendo.locked() \
            and time.time() - datos["config"].get("excelIntento", 0) > 60:
        # Falta la lista de egresos fijos: se lee el libro ahora mismo en segundo plano (sin esperar a Dirección)
        threading.Thread(target=_importar_excel, daemon=True).start()
    return jsonify(grados=datos["config"].get("grados", []), docentes=datos["config"].get("docentes", []))


@bp.post("/caja/entrar")
def caja_entrar():
    clave = "caja:" + _ip()
    if _bloqueado(clave):
        return jsonify(error=f"Demasiados intentos. Espera {_bloqueado(clave) // 60 + 1} min."), 429
    d = request.json or {}
    pin = str(d.get("pin", ""))
    datos = _cargar()
    candidatos = [u for u in datos["usuarios"] if not d.get("userId") or u["id"] == d.get("userId")]
    u = next((x for x in candidatos if hmac.compare_digest(x["pin"], pin)), None)
    if u is None:
        _fallo(clave)
        return jsonify(error="PIN incorrecto."), 401
    if not u.get("activo"):
        return jsonify(error="Tu acceso está bloqueado. Consulta con Dirección."), 403
    _intentos.pop(clave, None)
    session.permanent = True
    session["cf_user"] = u["id"]
    return jsonify(usuario=_publico(u))


@bp.post("/caja/salir")
def caja_salir():
    session.pop("cf_user", None)
    return jsonify(ok=True)


def _mios(datos: dict, u: dict) -> list[dict]:
    """Solo los últimos 5 registros de hoy de ese usuario: nunca totales del colegio."""
    hoy = datetime.now(ZONA).strftime("%Y-%m-%d")
    mios = [t for t in datos["tx"] if t.get("userId") == u["id"] and t.get("registrado", t["fecha"]) == hoy]
    campos = ("id", "fecha", "hora", "tipo", "categoria", "concepto", "monto", "metodoPago", "sync", "syncMsg")
    return [{k: t.get(k) for k in campos} for t in sorted(mios, key=lambda t: t["hora"], reverse=True)[:5]]


@bp.get("/caja/sesion")
def caja_sesion():
    _revisar_si_toca()
    datos = _cargar()
    u = _usuario_activo(datos)
    if u is None:
        bloqueado = any(x["id"] == session.get("cf_user") for x in datos["usuarios"])
        session.pop("cf_user", None)
        return jsonify(usuario=None, bloqueado=bloqueado)
    return jsonify(usuario=_publico(u), recientes=_mios(datos, u))


@bp.post("/caja/registrar")
def caja_registrar():
    with _candado:
        datos = _cargar()
        u = _usuario_activo(datos)
        if u is None:
            session.pop("cf_user", None)
            return jsonify(error="Tu acceso está bloqueado o tu sesión terminó.", bloqueado=True), 403
        campos, error = _validar(request.json or {})
        if error:
            return jsonify(error=error), 400
        if u["permiso"] == "ingresos" and campos["tipo"] != "ingreso":
            return jsonify(error="Tu acceso solo permite registrar ingresos."), 403
        if u["permiso"] == "gastos" and campos["tipo"] != "gasto":
            return jsonify(error="Tu acceso solo permite registrar gastos."), 403
        if u.get("tope") and campos["monto"] > float(u["tope"]):
            return jsonify(error=f"Tu tope por operación es S/ {float(u['tope']):,.2f}. Pide a Dirección que lo registre."), 403
        if u.get("demo") and _hay_destino(datos):
            return jsonify(error="Este acceso es de ejemplo y no puede escribir en el libro real. Pide a Dirección tu acceso en «Accesos»."), 403
        momento = _fecha_elegida((request.json or {}).get("fecha"))
        if momento is None:
            return jsonify(error="La fecha debe ser de hoy o de los últimos 60 días."), 400
        tx = {"id": _id(), **_sello(momento), **campos, "registradoPor": f"{u['cargo']} - {u['nombre']}",
              "registrado": datetime.now(ZONA).strftime("%Y-%m-%d"),
              "userId": u["id"], "sync": "pendiente" if _hay_destino(datos) else "sin_enlace"}
        datos["tx"].append(tx)
        _guardar(datos)
    if _hay_destino(datos):
        _en_segundo_plano(tx["id"], "crear")
    return jsonify(ok=True, recientes=_mios(datos, u))


# ---------------------------------------------------------------- filas borradas en la hoja

_ultima_revision = [0.0]


def _revisar_borrados() -> None:
    """Si alguien borró en el Sheets una fila que vino de la app, también se quita de la app (de todas las cuentas)."""
    datos = _cargar()
    url = datos["config"].get("webhook")
    if not url:
        return
    ok, r = _pedir(url, {"accion": "ids"}, limite=4 * 1024 * 1024, espera=60)
    if not ok or not isinstance(r, dict) or not isinstance(r.get("ids"), list):
        return                                   # script antiguo o sin respuesta: no se toca nada
    vivos = {str(x) for x in r["ids"]}
    limite = time.time() - 180                   # deja 3 minutos a lo recién enviado
    with _candado:
        datos = _cargar()
        quedan = [t for t in datos["tx"]
                  if not (t.get("sync") == "ok" and t.get("origen") != "excel" and not t.get("demo")
                          and t["id"] not in vivos and t.get("enviado", 0) < limite)]
        if len(quedan) != len(datos["tx"]):
            print(f"[colegio] {len(datos['tx']) - len(quedan)} registros se quitaron de la app porque ya no están en la hoja", flush=True)
            datos["tx"] = quedan
            _guardar(datos)


def _revisar_si_toca() -> None:
    if time.time() - _ultima_revision[0] > 60:
        _ultima_revision[0] = time.time()
        threading.Thread(target=_revisar_borrados, daemon=True).start()


# ---------------------------------------------------------------- balance (solo con permiso)

_balance_cache: dict = {}


def _resumen_balance(hoja: list) -> dict:
    """Ordena la pestaña BALANCE GENERAL (texto tal como se ve) en secciones para la app."""
    filas = [[str(c).strip() for c in (f or [])] + [""] * 14 for f in hoja if isinstance(f, list)]
    titulo = lambda f: f[0].upper()
    def pos(texto, desde=0):
        return next((i for i in range(desde, len(filas)) if titulo(filas[i]) == texto), None)

    cab = pos("CONCEPTO")
    meses = [m for m in filas[cab][1:] if m and m.upper() not in ("TOTAL", "% SOBRE INGRESOS")] if cab is not None else []
    col_total = len(meses) + 1

    def linea(f):
        return {"nombre": f[0], "total": f[col_total], "pct": f[col_total + 1]}

    def grupo(inicio, fin):
        a, b = pos(inicio), pos(fin)
        if a is None or b is None:
            return {"lineas": [], "total": ""}
        return {"lineas": [linea(f) for f in filas[a + 1:b] if f[0] and f[col_total] not in ("", "–")],
                "total": filas[b][col_total], "pct": filas[b][col_total + 1]}

    def valor(texto):
        i = next((i for i, f in enumerate(filas) if titulo(f).startswith(texto)), None)
        return filas[i][col_total] if i is not None else ""

    mensual = []
    i = pos("MES")
    if i is not None:
        for f in filas[i + 1:]:
            if not f[0]:
                break
            mensual.append({"mes": f[0], "ingresos": f[1], "egresos": f[2], "resultado": f[3], "margen": f[4], "saldo": f[5]})
    indicadores = []
    i = pos("INDICADOR")
    if i is not None:
        for f in filas[i + 1:]:
            if not f[0]:
                break
            indicadores.append({"nombre": f[0], "valor": f[1], "nota": f[2]})
    periodo = next((f"{f[2]} al {f[4]}" for f in filas if titulo(f).startswith("PERIODO")), "")
    return {
        "periodo": periodo,
        "ingresos": grupo("INGRESOS", "TOTAL INGRESOS"),
        "operativos": grupo("EGRESOS OPERATIVOS", "TOTAL EGRESOS OPERATIVOS"),
        "resultadoOperativo": valor("RESULTADO OPERATIVO"),
        "duenos": grupo("GASTOS DE LOS DUEÑOS", "TOTAL GASTOS DE LOS DUEÑOS"),
        "totalEgresos": valor("TOTAL EGRESOS ("),
        "resultadoNeto": valor("RESULTADO NETO"),
        "mensual": mensual,
        "indicadores": indicadores,
    }


@bp.get("/caja/balance")
def caja_balance():
    datos = _cargar()
    u = _usuario_activo(datos)
    if u is None:
        return jsonify(error="Tu acceso está bloqueado o tu sesión terminó.", bloqueado=True), 403
    if not u.get("verBalance"):
        return jsonify(error="No tienes permiso para ver el balance."), 403
    url = datos["config"].get("webhook")
    if not url:
        return jsonify(error="El libro todavía no está conectado con el script."), 503
    if _balance_cache.get("t", 0) > time.time() - 45 and request.args.get("forzar") != "1":
        return jsonify(_balance_cache["r"])
    ok, r = _pedir(url, {"accion": "balance"}, limite=400 * 1024, espera=60)
    if not ok and "no reconocido" in str(r).lower():
        ok, r = True, {}
    if not ok:
        return jsonify(error=f"No pude leer el balance del libro: {r}"), 502
    if "resultado" not in r:
        return jsonify(error="El script de tu Google Sheets es una versión anterior. Dirección debe copiar el código "
                             "nuevo del panel («Conexión con Excel») y publicarlo como «Nueva versión».", actualizar=True), 409
    if not r.get("hoja"):
        return jsonify(error="El script de tu Google Sheets es una versión anterior. Dirección debe copiar el código "
                             "nuevo del panel («Conexión con Excel») y publicarlo como «Nueva versión».", actualizar=True), 409
    campos = ("ingresos", "egresos", "resultado", "ultimosIngresos", "ultimosGastos")
    salida = {k: r.get(k) for k in campos}
    salida["resumen"] = _resumen_balance(r["hoja"])
    salida["leido"] = datetime.now(ZONA).strftime("%H:%M")
    _balance_cache.update(t=time.time(), r=salida)
    return jsonify(salida)


# ---------------------------------------------------------------- pagos por identificar


def _puede_identificar(datos: dict):
    """Dirección o una persona de la Mini-App que pueda registrar ingresos."""
    if session.get("cf_admin"):
        return "Dirección"
    u = _usuario_activo(datos)
    if u and u["permiso"] in ("ambos", "ingresos"):
        return f"{u['cargo']} - {u['nombre']}"
    return None


def _por_identificar(datos: dict) -> list[dict]:
    campos = ("id", "fecha", "hora", "monto", "metodoPago", "nOperacion", "nota", "registradoPor", "sync")
    lista = [t for t in datos["tx"] if t.get("porIdentificar") and t.get("tipo") == "ingreso" and t.get("origen") != "excel"]
    return [{k: t.get(k, "") for k in campos} for t in sorted(lista, key=lambda t: (t["fecha"], t["hora"]), reverse=True)]


@bp.get("/caja/por-identificar")
def caja_por_identificar():
    datos = _cargar()
    if _puede_identificar(datos) is None:
        return jsonify(error="Ingresa tu PIN."), 401
    return jsonify(pagos=_por_identificar(datos))


@bp.post("/caja/identificar/<tid>")
def caja_identificar(tid):
    """Asigna el alumno, el grado y los meses a un pago que entró sin saber de quién era."""
    with _candado:
        datos = _cargar()
        quien = _puede_identificar(datos)
        if quien is None:
            return jsonify(error="Tu acceso no permite identificar pagos."), 403
        tx = next((t for t in datos["tx"] if t["id"] == tid), None)
        if tx is None or not tx.get("porIdentificar"):
            return jsonify(error="Ese pago ya fue identificado o ya no existe."), 404
        d = request.json or {}
        if not str(d.get("alumno") or "").strip():
            return jsonify(error="Elige al alumno."), 400
        campos, error = _validar({"grado": d.get("grado"), "alumno": d.get("alumno"), "meses": d.get("meses") or [],
                                  "concepto": "", "categoria": "", "porIdentificar": False}, base=tx)
        if error:
            return jsonify(error=error), 400
        nota = tx.get("nota", "")
        tx.update(campos)
        tx["identificado"] = {"por": quien, "cuando": datetime.now(ZONA).strftime("%Y-%m-%d %H:%M"), "nota": nota}
        enviar = _hay_destino(datos) and tx.get("sync") != "ejemplo"
        if enviar:
            tx["sync"] = "pendiente"
        _guardar(datos)
    if enviar:
        _en_segundo_plano(tid, "actualizar")
    return jsonify(ok=True, pagos=_por_identificar(datos))


# ================================================================ Dirección


@bp.post("/admin/entrar")
def admin_entrar():
    clave = "admin:" + _ip()
    if _bloqueado(clave):
        return jsonify(error=f"Demasiados intentos. Espera {_bloqueado(clave) // 60 + 1} min."), 429
    datos = _cargar()
    if not hmac.compare_digest(datos["config"]["adminPin"], str((request.json or {}).get("pin", ""))):
        _fallo(clave)
        return jsonify(error="PIN incorrecto."), 401
    _intentos.pop(clave, None)
    session.permanent = True
    session["cf_admin"] = True
    return jsonify(ok=True)


@bp.post("/admin/salir")
def admin_salir():
    session.pop("cf_admin", None)
    return jsonify(ok=True)


def _estado(datos: dict):
    c = datos["config"]
    demo_tx = any(t.get("demo") for t in datos["tx"])
    demo_usuarios = any(u.get("demo") for u in datos["usuarios"])
    return jsonify(config={"webhook": c.get("webhook", ""), "metaMensual": c.get("metaMensual", 0), "colegio": c.get("colegio", ""),
                           "excelLink": _enlace_excel(datos), "excelInfo": c.get("excelInfo"),
                           "claveScript": _clave_script(), "scriptVersion": c.get("scriptVersion", 0),
                           "google": {"conectado": TOKEN_SHEETS.exists(), "cuenta": c.get("googleCuenta", ""), "libro": c.get("googleLibro", "")}},
                   pinPorDefecto=c["adminPin"] == "0000", usuarios=datos["usuarios"], tx=datos["tx"],
                   demo=demo_tx or demo_usuarios, demoTx=demo_tx,
                   categorias=CATEGORIAS, metodos=METODOS, hoy=datetime.now(ZONA).strftime("%Y-%m-%d"))


@bp.get("/admin/datos")
@admin
def admin_datos():
    _revisar_si_toca()
    datos = _cargar()
    _refrescar_si_toca(datos)
    return _estado(datos)


@bp.post("/admin/excel/leer")
@admin
def admin_excel_leer():
    """Vincula (si llega un enlace nuevo) y lee ahora mismo el libro de Google Sheets u OneDrive."""
    d = request.json or {}
    enlace = str(d["enlace"]).strip() if "enlace" in d else _enlace_excel(_cargar())
    if not enlace:
        return jsonify(error="Pega primero el enlace de tu Google Sheets o de tu Excel en OneDrive."), 400
    problema = colegio_excel.revisar_enlace(enlace)
    if problema:
        return jsonify(error=problema), 400
    info = _importar_excel(enlace)
    if not info.get("ok"):
        return jsonify(error=info["error"]), 502
    return _estado(_cargar())


@bp.post("/admin/excel/desvincular")
@admin
def admin_excel_desvincular():
    with _candado:
        datos = _cargar()
        datos["tx"] = [t for t in datos["tx"] if t.get("origen") != "excel"]
        datos["config"]["excelLink"] = ""
        datos["config"].pop("excelInfo", None)
        _guardar(datos)
    return _estado(datos)


@bp.post("/admin/config")
@admin
def admin_config():
    d = request.json or {}
    with _candado:
        datos = _cargar()
        c = datos["config"]
        if "pinNuevo" in d:
            pin = str(d["pinNuevo"])
            if not (pin.isdigit() and len(pin) == 4):
                return jsonify(error="El PIN debe tener 4 dígitos."), 400
            c["adminPin"] = pin
        if "webhook" in d:
            url = str(d["webhook"]).strip()
            if url and _url_segura(url):
                return jsonify(error=_url_segura(url)), 400
            if url != c.get("webhook"):
                c["scriptVersion"] = 0             # hasta probar el nuevo enlace
            c["webhook"] = url
        if "metaMensual" in d:
            c["metaMensual"] = max(0, float(d["metaMensual"] or 0))
        if "colegio" in d:
            c["colegio"] = str(d["colegio"]).strip()[:60]
        _guardar(datos)
    return _estado(datos)


def _datos_usuario(d: dict, datos: dict, propio: str | None = None):
    nombre, cargo, pin = str(d.get("nombre", "")).strip()[:40], str(d.get("cargo", "")).strip()[:40], str(d.get("pin", ""))
    if not nombre:
        return None, "Escribe el nombre."
    if not (pin.isdigit() and len(pin) == 4):
        return None, "El PIN debe tener 4 dígitos."
    if any(u["pin"] == pin and u["id"] != propio for u in datos["usuarios"]):
        return None, "Ese PIN ya lo usa otra persona."
    permiso = d.get("permiso") if d.get("permiso") in PERMISOS else "ambos"
    try:
        tope = max(0, float(d.get("tope") or 0))
    except (TypeError, ValueError):
        return None, "El tope no es válido."
    return {"nombre": nombre, "cargo": cargo, "pin": pin, "permiso": permiso, "tope": tope, "activo": bool(d.get("activo", True)),
            "verBalance": bool(d.get("verBalance"))}, None


@bp.post("/admin/usuarios")
@admin
def admin_usuario_nuevo():
    with _candado:
        datos = _cargar()
        campos, error = _datos_usuario(request.json or {}, datos)
        if error:
            return jsonify(error=error), 400
        datos["usuarios"].append({"id": _id(), **campos})
        _guardar(datos)
    return _estado(datos)


@bp.put("/admin/usuarios/<uid>")
@admin
def admin_usuario_editar(uid):
    with _candado:
        datos = _cargar()
        u = next((x for x in datos["usuarios"] if x["id"] == uid), None)
        if u is None:
            return jsonify(error="Esa persona ya no existe."), 404
        d = request.json or {}
        if set(d) == {"activo"}:                       # interruptor Activar / Bloquear
            u["activo"] = bool(d["activo"])
        else:
            campos, error = _datos_usuario({**u, **d}, datos, propio=uid)
            if error:
                return jsonify(error=error), 400
            u.update(campos)
        _guardar(datos)
    return _estado(datos)


@bp.delete("/admin/usuarios/<uid>")
@admin
def admin_usuario_borrar(uid):
    with _candado:
        datos = _cargar()
        datos["usuarios"] = [u for u in datos["usuarios"] if u["id"] != uid]
        _guardar(datos)
    return _estado(datos)


@bp.put("/admin/tx/<tid>")
@admin
def admin_tx_editar(tid):
    with _candado:
        datos = _cargar()
        tx = next((t for t in datos["tx"] if t["id"] == tid), None)
        if tx is None:
            return jsonify(error="Ese registro ya no existe."), 404
        if tx.get("origen") == "excel":
            return jsonify(error="Este registro viene de tu Excel: corrígelo allí y pulsa «Actualizar»."), 400
        d = request.json or {}
        campos, error = _validar(d, base=tx)
        if error:
            return jsonify(error=error), 400
        tx.update(campos)
        if d.get("fecha"):
            try:
                dia = datetime.strptime(d["fecha"], "%Y-%m-%d")
                tx.update(fecha=d["fecha"], semana=dia.isocalendar().week, mes=MESES[dia.month - 1])
            except ValueError:
                return jsonify(error="La fecha no es válida."), 400
        tx["editado"] = datetime.now(ZONA).strftime("%Y-%m-%d %H:%M")
        enviar = _hay_destino(datos) and tx.get("sync") != "ejemplo"
        if enviar:
            tx["sync"] = "pendiente"
        _guardar(datos)
    if enviar:
        _en_segundo_plano(tid, "actualizar")
    return _estado(datos)


@bp.delete("/admin/tx/<tid>")
@admin
def admin_tx_borrar(tid):
    with _candado:
        datos = _cargar()
        tx = next((t for t in datos["tx"] if t["id"] == tid), None)
        if tx and tx.get("origen") == "excel":
            return jsonify(error="Este registro viene de tu Excel: bórralo allí y pulsa «Actualizar»."), 400
        datos["tx"] = [t for t in datos["tx"] if t["id"] != tid]
        _guardar(datos)
    if tx and tx.get("sync") == "ok" and _hay_destino(datos):
        threading.Thread(target=_enviar_registro, args=(datos, tx, "eliminar"), daemon=True).start()
    return _estado(datos)


@bp.post("/admin/limpiar-ejemplo")
@admin
def admin_limpiar():
    with _candado:
        datos = _cargar()
        datos["tx"] = [t for t in datos["tx"] if not t.get("demo")]
        datos["usuarios"] = [u for u in datos["usuarios"] if not u.get("demo")]
        _guardar(datos)
    return _estado(datos)


@bp.post("/admin/sync/probar")
@admin
def admin_probar():
    datos = _cargar()
    if TOKEN_SHEETS.exists() and not (request.json or {}).get("webhook"):
        return _probar_google(datos)
    url = str((request.json or {}).get("webhook") or datos["config"].get("webhook", "")).strip()
    if not url:
        return jsonify(error="Pega primero el enlace de tu Excel o Google Sheets."), 400
    prueba = {"id": "PRUEBA", **_sello(datetime.now(ZONA)), "tipo": "ingreso", "categoria": "Pensiones", "meses": [],
              "concepto": "Prueba de conexión – ColegioFinanzas OS", "monto": 1, "metodoPago": "Efectivo", "registradoPor": "Dirección"}
    ok, r = _pedir(url, _fila(prueba, "prueba"))
    mensaje = r if not ok else str(r.get("mensaje") or "Recibido por la hoja")
    if ok:
        with _candado:
            datos = _cargar()
            datos["config"]["scriptVersion"] = int(r.get("version") or 1) if url == datos["config"].get("webhook") else datos["config"].get("scriptVersion", 0)
            _guardar(datos)
        if r.get("version", 1) < 2:
            mensaje += " · Tu script es de una versión anterior: copia el código nuevo del panel (trae la clave de seguridad)."
    return jsonify(ok=ok, mensaje=mensaje, enviado=_fila(prueba, "prueba")), (200 if ok else 502)


@bp.post("/admin/sync/pendientes")
@admin
def admin_pendientes():
    datos = _cargar()
    if not _hay_destino(datos):
        return jsonify(error="Conecta primero tu cuenta de Google (o pega el enlace de Apps Script)."), 400
    pendientes = [t["id"] for t in datos["tx"] if t.get("sync") in ("pendiente", "error", "sin_enlace")]
    for tid in pendientes[:300]:
        _sincronizar(tid, "crear", intentos=1)
    datos = _cargar()
    hechos = sum(1 for t in datos["tx"] if t["id"] in pendientes and t.get("sync") == "ok")
    return jsonify(enviados=hechos, fallidos=len(pendientes[:300]) - hechos, restantes=max(0, len(pendientes) - 300))


# ================================================================ conexión directa con Google Sheets


def _probar_google(datos: dict):
    libro = _libro_id(datos)
    if not libro:
        return jsonify(ok=False, mensaje="Vincula primero el enlace de tu Google Sheets (arriba)."), 400
    creds = colegio_sheets.credenciales(TOKEN_SHEETS)
    if creds is None:
        return jsonify(ok=False, mensaje="La conexión con Google venció: vuelve a pulsar «Conectar con Google»."), 502
    try:
        titulo = colegio_sheets.probar(creds, libro)
    except colegio_sheets.ErrorHoja as e:
        return jsonify(ok=False, mensaje=str(e)), 502
    with _candado:
        datos = _cargar()
        datos["config"]["googleLibro"] = titulo
        _guardar(datos)
    return jsonify(ok=True, mensaje=f"Conexión correcta con «{titulo}»: los registros se escribirán ahí.")


@bp.post("/admin/google/desconectar")
@admin
def admin_google_desconectar():
    TOKEN_SHEETS.unlink(missing_ok=True)
    with _candado:
        datos = _cargar()
        datos["config"].pop("googleCuenta", None)
        _guardar(datos)
    return _estado(datos)


def guardar_conexion_google(creds_json: str, cuenta: str = "") -> None:
    """La llama el regreso de Google (web.py) tras autorizar el acceso al libro."""
    TOKEN_SHEETS.parent.mkdir(parents=True, exist_ok=True)
    TOKEN_SHEETS.write_text(creds_json)
    with _candado:
        datos = _cargar()
        datos["config"]["googleCuenta"] = cuenta
        _guardar(datos)
