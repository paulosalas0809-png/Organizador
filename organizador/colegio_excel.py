"""ColegioFinanzas OS — lectura del libro del colegio guardado en Google Sheets o en OneDrive.

Descarga el archivo (Google Sheets se exporta como .xlsx) desde su enlace para compartir y convierte las hojas de gastos e ingresos
en movimientos. Si una fila no tiene fecha, toma la fecha inmediata anterior de esa hoja.
"""

from __future__ import annotations

import io
import re
import unicodedata
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from http.cookiejar import CookieJar
from urllib.parse import urlparse

MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"]
TAMANO_MAXIMO = 15 * 1024 * 1024
NAVEGADOR = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"

CAT_INGRESO = "Pensiones"
CAT_OTROS = "Pagos a personas y otros"
# Se revisan en orden: la primera regla que coincide con el concepto decide la categoría.
REGLAS_GASTO = [
    ("Servicios, impuestos y trámites", r"\b(luz|agua|internet|gas|telefono|celular|sunat|sumat|municip\w*|munici\w*|muni|siagie|ugel\w*|contador|fraccionamiento|arbitrios|predial)\b"),
    ("Alimentación y cocina", r"(cocin|cocni|cocia|almuerz|almuez|cena\b|desayun|desyun|lonche|menu|gaseosa|tamal|fruta|compras|pollada|polleria|poilleria|pescado|\bcuy\b|cerveza|vino|chancho|golosina|compartir|viveres|mercado|pan\b|queso|pollo|arroz|azucar|leche|comida|carne|verdura)"),
    ("Transporte y movilidad", r"(gasolina|peaje|movilidad|pasaje|\bvan\b|carro|aceite|frenos|taxi|combustible|blanquita)"),
    ("Mantenimiento y materiales", r"(arregl|aregl|pintur|pinutr|sillas|carpeta|impresora|proyector|mayolica|inodoro|libros|material|limpieza|fumig|extintor|repisa|gras\b|toldo|mobiliario|moviliario|water|escenario|gigantografia|utiles|detergente|copias|plastico)"),
]


NO_MOVIMIENTOS = ("dashboard", "balance", "calculo", "categoria", "revisar")
# Hojas que no son listas de alumnos aunque tengan una columna «ALUMNO»
NO_GRADOS = NO_MOVIMIENTOS + ("gasto", "ingreso", "deudor", "presupuesto", "hoja1")


class ErrorExcel(Exception):
    """Problema que se le puede explicar a Dirección tal cual."""


# ---------------------------------------------------------------- descarga


_GOOGLE_ID = re.compile(r"/spreadsheets/d/([A-Za-z0-9_-]{20,})")


def _dominio_onedrive(host: str) -> bool:
    host = (host or "").lower()
    return host in ("1drv.ms", "onedrive.live.com") or host.endswith(
        (".sharepoint.com", ".onedrive.com", ".1drv.com", ".live.com", ".microsoftpersonalcontent.com"))


def _dominio_google(host: str) -> bool:
    host = (host or "").lower()
    return host == "docs.google.com" or host.endswith(".googleusercontent.com")


def _dominio_permitido(host: str) -> bool:
    return _dominio_onedrive(host) or _dominio_google(host)


def es_google(enlace: str) -> bool:
    p = urlparse(enlace or "")
    return (p.hostname or "").lower() == "docs.google.com" and bool(_GOOGLE_ID.search(p.path))


def revisar_enlace(enlace: str) -> str | None:
    p = urlparse(enlace)
    if p.scheme != "https" or not p.hostname:
        return "El enlace debe empezar con https://"
    if (p.hostname or "").lower() == "docs.google.com":
        return None if es_google(enlace) else "Pega el enlace de tu hoja de Google Sheets (https://docs.google.com/spreadsheets/d/…)."
    if not _dominio_onedrive(p.hostname):
        return "Pega el enlace de «Compartir» de tu Google Sheets o de tu Excel en OneDrive."
    return None


class _SoloPermitidos(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        p = urlparse(newurl)
        if p.scheme != "https" or not _dominio_permitido(p.hostname):
            raise ErrorExcel("El enlace llevó a un sitio que no es Google ni OneDrive.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _url_descarga(enlace: str) -> str:
    if es_google(enlace):
        hoja = _GOOGLE_ID.search(urlparse(enlace).path).group(1)
        return f"https://docs.google.com/spreadsheets/d/{hoja}/export?format=xlsx"
    return enlace + ("&" if "?" in enlace else "?") + "download=1"


def descargar(enlace: str) -> bytes:
    """Baja el .xlsx de un Google Sheets o de un OneDrive compartido como «cualquier persona con el vínculo»."""
    problema = revisar_enlace(enlace)
    if problema:
        raise ErrorExcel(problema)
    origen = "Google Sheets" if es_google(enlace) else "OneDrive"
    abridor = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()), _SoloPermitidos())
    try:
        with abridor.open(urllib.request.Request(_url_descarga(enlace), headers={"User-Agent": NAVEGADOR}), timeout=60) as r:
            contenido = r.read(TAMANO_MAXIMO + 1)
    except ErrorExcel:
        raise
    except urllib.error.HTTPError as e:
        raise ErrorExcel(f"{origen} respondió con error {e.code}. Revisa que el archivo siga compartido con «cualquier persona con el enlace».") from e
    except Exception as e:
        raise ErrorExcel(f"No se pudo conectar con {origen} ({type(e).__name__}).") from e
    if len(contenido) > TAMANO_MAXIMO:
        raise ErrorExcel("El archivo pesa más de 15 MB.")
    if not contenido.startswith(b"PK"):
        raise ErrorExcel(f"{origen} no entregó el archivo. Compártelo como «Cualquier persona que tenga el enlace» (Lector).")
    return contenido


# ---------------------------------------------------------------- lectura


def _plano(texto) -> str:
    s = unicodedata.normalize("NFD", str(texto or "")).encode("ascii", "ignore").decode()
    return " ".join(s.lower().split())


def _monto(v) -> float | None:
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return round(float(v), 2)
    s = re.sub(r"[^\d,.\-]", "", str(v))
    if "," in s and "." not in s:
        s = s.replace(",", ".")
    s = s.replace(",", "")
    try:
        return round(float(s), 2)
    except ValueError:
        return None


def _fecha(v) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if isinstance(v, (int, float)) and not isinstance(v, bool) and 40000 <= v <= 60000:
        return date(1899, 12, 30) + timedelta(days=int(v))    # número de serie de fecha sin formato
    if isinstance(v, str):
        m = re.match(r"\s*(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\s*$", v)
        if m:
            d, mes, a = (int(x) for x in m.groups())
            try:
                return date(a + 2000 if a < 100 else a, mes, d)
            except ValueError:
                return None
    return None


def _texto(v) -> str:
    return " ".join(str(v).split()) if v is not None else ""


def categoria_gasto(concepto: str) -> str:
    plano = _plano(concepto)
    for categoria, patron in REGLAS_GASTO:
        if re.search(patron, plano):
            return categoria
    return CAT_OTROS


def _medio(valor: str) -> str:
    v = _plano(valor).upper()
    if "BCP" in v:
        return "BCP"
    if "BBV" in v:
        return "BBVA"
    if v.startswith("EFE"):
        return "Efectivo"
    if "YAPE" in v or "PLIN" in v:
        return "Yape / Plin"
    return _texto(valor)[:30] or "Sin especificar"


def _columnas(encabezados: list, reglas: dict) -> dict:
    """Ubica cada columna por el texto de su encabezado (la primera que coincide)."""
    cols = {}
    for i, titulo in enumerate(encabezados):
        t = _plano(titulo)
        for clave, palabras in reglas.items():
            if clave not in cols and t and any(p in t for p in palabras):
                cols[clave] = i
                break
    return cols


def leer(contenido: bytes) -> tuple[list[dict], dict]:
    """Devuelve (movimientos, resumen) a partir del libro. No modifica el archivo."""
    try:
        from openpyxl import load_workbook
        libro = load_workbook(io.BytesIO(contenido), data_only=True, read_only=True)
    except Exception as e:
        raise ErrorExcel("No pude abrir el archivo: ¿es un Excel (.xlsx)?") from e

    tx: list[dict] = []
    info = {"hojas": [], "ingresos": 0, "gastos": 0, "totalIngresos": 0.0, "totalGastos": 0.0,
            "fechasCompletadas": 0, "omitidas": 0}

    excluidas = _excluidas(libro)
    for n, hoja in enumerate(libro.worksheets):
        titulo = _plano(hoja.title)
        if any(p in titulo for p in NO_MOVIMIENTOS):
            continue                                       # tableros y hojas de cálculo, no datos
        tipo = "gasto" if "gasto" in titulo else "ingreso" if "ingreso" in titulo else None
        if tipo is None:
            continue
        filas = hoja.iter_rows(values_only=True)
        encabezados = list(next(filas, ()) or ())
        if tipo == "gasto":
            cols = _columnas(encabezados, {"fecha": ["fecha"], "monto": ["monto", "importe"], "concepto": ["gasto", "concepto", "detalle", "descripcion"]})
        else:
            cols = _columnas(encabezados, {"fecha": ["fecha"], "monto": ["importe", "monto"], "nombre": ["nombre", "alumno"],
                                           "medio": ["tipo"], "grado": ["grado"], "mes": ["mes"]})
        if "fecha" not in cols or "monto" not in cols:
            continue

        def celda(fila, clave):
            i = cols.get(clave)
            return fila[i] if i is not None and i < len(fila) else None

        usadas = set(cols.values()) | {i for i, t in enumerate(encabezados) if _plano(t) == "id app"}
        ultima: date | None = None
        cuenta = 0
        for numero, fila in enumerate(filas, start=2):
            if not fila or all(v is None for v in fila):
                continue
            propia = _fecha(celda(fila, "fecha"))
            if propia:
                ultima = propia
            monto = _monto(celda(fila, "monto"))
            if monto is None:
                continue                                   # fila sin importe: separador o nota
            if monto <= 0 or ultima is None:
                info["omitidas"] += 1                      # importe en cero, o aún no apareció ninguna fecha
                continue
            if tipo == "gasto" and numero in excluidas:
                continue                                   # sueldo que ya está en la planilla de docentes
            if propia is None:
                info["fechasCompletadas"] += 1             # regla: usar la fecha inmediata anterior
            if tipo == "gasto":
                concepto = _texto(celda(fila, "concepto"))
                categoria, medio, operacion = categoria_gasto(concepto), "Sin especificar", ""
            else:
                partes = [_texto(celda(fila, c)) for c in ("nombre", "grado", "mes")]
                notas = [_texto(v) for i, v in enumerate(fila) if i not in usadas and isinstance(v, str) and v.strip()]
                concepto = " · ".join(p for p in partes + notas if p)
                crudo = _texto(celda(fila, "medio"))
                categoria, medio = CAT_INGRESO, _medio(crudo)
                operacion = crudo if crudo.upper() != medio.upper() else ""
            tx.append({
                "id": f"x{tipo[0]}{n}-{numero}", "fecha": ultima.isoformat(), "hora": "00:00:00",
                "semana": ultima.isocalendar()[1], "mes": MESES[ultima.month - 1], "tipo": tipo,
                "categoria": categoria, "concepto": concepto[:120], "monto": monto, "metodoPago": medio,
                "nOperacion": operacion[:40], "registradoPor": "Excel", "userId": None,
                "sync": "excel", "origen": "excel", "fila": numero, "hoja": hoja.title.strip(),
            })
            cuenta += 1
            info["ingresos" if tipo == "ingreso" else "gastos"] += 1
            info["totalIngresos" if tipo == "ingreso" else "totalGastos"] += monto
        if tipo == "gasto":
            planilla = _planilla(hoja, n, ultima.year if ultima else date.today().year)
            tx.extend(planilla)
            cuenta += len(planilla)
            info["gastos"] += len(planilla)
            info["totalGastos"] += sum(t["monto"] for t in planilla)
        info["hojas"].append({"nombre": hoja.title.strip(), "tipo": tipo, "filas": cuenta})

    if not info["hojas"]:
        raise ErrorExcel("No encontré hojas de «GASTOS» o «INGRESOS» con columnas FECHA y MONTO/IMPORTE.")
    info["totalIngresos"], info["totalGastos"] = round(info["totalIngresos"], 2), round(info["totalGastos"], 2)
    tx.sort(key=lambda t: (t["fecha"], t["tipo"], t["fila"]))
    return tx, info


def leer_alumnos(contenido: bytes) -> list[dict]:
    """Lista de grados con sus alumnos y pensión, leída de las hojas que tienen una columna «ALUMNO».

    Devuelve [{"hoja": "INICIAL 3", "alumnos": [{"nombre": "...", "pension": 270.0}, ...]}, ...].
    """
    from openpyxl import load_workbook
    libro = load_workbook(io.BytesIO(contenido), data_only=True, read_only=True)
    grados = []
    for hoja in libro.worksheets:
        if any(p in _plano(hoja.title) for p in NO_GRADOS):
            continue
        filas = list(hoja.iter_rows(min_row=1, max_row=300, values_only=True))
        cabecera = next((i for i, f in enumerate(filas[:6]) if any(_plano(v) == "alumno" for v in (f or ()))), None)
        if cabecera is None:
            continue
        titulos = [_plano(v) for v in filas[cabecera]]
        col_nombre = titulos.index("alumno")
        col_pago = next((i for i, t in enumerate(titulos) if t.startswith("pago")), None)
        alumnos, vistos = [], set()
        for f in filas[cabecera + 1:]:
            if any("matricula 2027" in _plano(v) for v in (f or ()) if isinstance(v, str)):
                break                                 # debajo empieza el cuadro de matrículas del año siguiente
            nombre = _texto(f[col_nombre]) if f and col_nombre < len(f) else ""
            if not re.search(r"[a-zA-Z]{2,}", nombre) or len(nombre) < 4 or "total" in _plano(nombre):
                continue
            if _plano(nombre) in vistos:
                continue
            vistos.add(_plano(nombre))
            pension = _monto(f[col_pago]) if col_pago is not None and col_pago < len(f) else None
            alumnos.append({"nombre": nombre, "pension": pension or 0})
        if alumnos:
            grados.append({"hoja": hoja.title, "alumnos": sorted(alumnos, key=lambda a: _plano(a["nombre"]))})
    return grados


# ---------------------------------------------------------------- planilla de docentes (en la hoja de gastos)

CAT_PLANILLA = "Planilla Docente/Administrativa"
_MESES_PLANOS = {_plano(m): i + 1 for i, m in enumerate(MESES)} | {"septiembre": 9, "seiembre": 9}


def _bloque_planilla(hoja):
    """Ubica la planilla dentro de la hoja de gastos: (filas, col. del nombre, col. del sueldo, {col: mes})."""
    filas = list(hoja.iter_rows(min_row=1, max_row=80, values_only=True))
    if not filas:
        return None
    titulos = [_plano(v) for v in filas[0]]
    col = next((i for i, t in enumerate(titulos) if t.startswith("docente")), None)
    if col is None:
        return None
    sueldo = next((i for i in range(col + 1, len(titulos)) if titulos[i].startswith("sueldo")), None)
    meses = {i: _MESES_PLANOS[titulos[i]] for i in range(col + 1, len(titulos)) if titulos[i] in _MESES_PLANOS}
    return filas, col, sueldo, meses


def _filas_planilla(filas, col):
    for numero, fila in enumerate(filas[1:], start=2):
        nombre = _texto(fila[col]) if fila and col < len(fila) else ""
        if "total" in _plano(nombre) or nombre.startswith("Anota"):
            break
        if nombre:
            yield numero, nombre, fila


def leer_docentes(contenido: bytes) -> list[dict]:
    """Personal de la planilla («EGRESOS FIJOS»): [{"nombre": "MIS MONICA", "sueldo": 2100.0, "concepto": "MIS MONICA"}, ...].

    «concepto» es cómo se anota su pago en GASTOS 2026 para que la hoja lo reconozca (columna «ANOTAR EN GASTOS COMO»)."""
    from openpyxl import load_workbook
    libro = load_workbook(io.BytesIO(contenido), data_only=True, read_only=True)
    hojas = sorted(libro.worksheets, key=lambda h: "fijo" not in _plano(h.title))   # primero «EGRESOS FIJOS»
    for hoja in hojas:
        if any(p in _plano(hoja.title) for p in NO_MOVIMIENTOS):
            continue
        bloque = _bloque_planilla(hoja)
        if bloque:
            filas, col, sueldo, _ = bloque
            titulos = [_plano(v) for v in filas[0]]
            anotar = next((i for i, t in enumerate(titulos) if t.startswith("anotar")), None)
            celda = lambda f, i: f[i] if i is not None and i < len(f) else None  # noqa: E731
            docentes = []
            for _, nombre, f in _filas_planilla(filas, col):
                sueldo_ = _monto(celda(f, sueldo)) or 0
                concepto = _texto(celda(f, anotar)) if anotar is not None else nombre
                if anotar is not None and not concepto:
                    continue                                # filas sin persona (PAGO, SERVICIOS, COMIDAS)
                docentes.append({"nombre": nombre, "sueldo": sueldo_, "concepto": concepto or nombre})
            return docentes
    return []


def _planilla(hoja, n: int, anio: int) -> list[dict]:
    """Cada casilla con monto de la planilla es un gasto del último día de su mes."""
    bloque = _bloque_planilla(hoja)
    if not bloque:
        return []
    filas, col, _, meses = bloque
    tx = []
    for numero, nombre, fila in _filas_planilla(filas, col):
        for c, mes in meses.items():
            monto = _monto(fila[c]) if c < len(fila) else None
            if not monto or monto <= 0:
                continue
            dia = (date(anio + (mes == 12), mes % 12 + 1, 1) - timedelta(days=1))
            tx.append({
                "id": f"xp{n}-{numero}-{mes}", "fecha": dia.isoformat(), "hora": "00:00:00", "semana": dia.isocalendar()[1],
                "mes": MESES[mes - 1], "tipo": "gasto", "categoria": CAT_PLANILLA, "concepto": f"Planilla · {nombre}",
                "monto": monto, "metodoPago": "Sin especificar", "nOperacion": "", "registradoPor": "Excel", "userId": None,
                "sync": "excel", "origen": "excel", "fila": numero, "hoja": hoja.title.strip(),
            })
    return tx


def _excluidas(libro) -> set[int]:
    """Filas de la hoja de gastos que la hoja CALCULOS no cuenta porque ese sueldo ya está en la planilla."""
    hoja = next((h for h in libro.worksheets if "calculo" in _plano(h.title)), None)
    if hoja is None:
        return set()
    filas = hoja.iter_rows(min_row=1, min_col=24, max_col=24, values_only=True)
    titulo = next(filas, (None,))[0]
    if not _plano(titulo).startswith("r_excluir"):
        return set()
    return {numero for numero, (v,) in enumerate(filas, start=2) if v is True or _plano(v) == "true"}
