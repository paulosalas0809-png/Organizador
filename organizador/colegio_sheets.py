"""ColegioFinanzas OS — escritura directa en el libro del colegio (Google Sheets API).

Con la cuenta de Google que Dirección conecta una sola vez, el servidor escribe cada registro de la Mini-App:
  · Gasto   → fila nueva en GASTOS 2026 (concepto, monto, fecha).
  · Pago a docente → el monto se suma en su casilla del mes en la planilla (columna «DOCENTE / PERSONAL» de
              GASTOS 2026); en la lista de gastos queda solo una línea de constancia, sin monto, para no contarlo dos veces.
  · Ingreso → fila nueva en INGRESOS 2026 REGULAR (fecha, alumno, medio, importe, grado, mes) y el monto
              se suma en la casilla del alumno y del mes en la hoja de su grado.
Cada fila guarda el código del registro en la columna «ID APP», para corregirla o borrarla después.
"""

from __future__ import annotations

import unicodedata
from datetime import date

from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

SCOPES = ["https://www.googleapis.com/auth/spreadsheets"]
HOJA_GASTOS = "GASTOS 2026"
HOJA_INGRESOS = "INGRESOS 2026 REGULAR"
COLUMNA_ID = "ID APP"
MESES = {
    "Matrícula": ["MATRICULA"], "Marzo": ["MARZO"], "Abril": ["ABRIL"], "Mayo": ["MAYO"], "Junio": ["JUNIO"],
    "Julio": ["JULIO"], "Agosto": ["AGOSTO"], "Setiembre": ["SETIEMBRE", "SEIEMBRE", "SEPTIEMBRE", "SETIEMB"],
    "Octubre": ["OCTUBRE"], "Noviembre": ["NOVIEMBRE"], "Diciembre": ["DICIEMBRE"],
}


class ErrorHoja(Exception):
    """Problema que se puede mostrar tal cual en el panel."""


# ---------------------------------------------------------------- conexión


def credenciales(archivo) -> Credentials | None:
    if not archivo.exists():
        return None
    creds = Credentials.from_authorized_user_file(str(archivo), SCOPES)
    if not creds.valid:
        if not (creds.expired and creds.refresh_token):
            return None
        try:
            creds.refresh(Request())
        except RefreshError:
            return None
        archivo.write_text(creds.to_json())
    return creds


def _servicio(creds: Credentials):
    return build("sheets", "v4", credentials=creds, cache_discovery=False).spreadsheets()


def _explicar(e: HttpError) -> str:
    texto = str(e)
    if e.status_code == 403 and ("has not been used" in texto or "is disabled" in texto):
        return "Activa la «Google Sheets API» en tu proyecto de Google Cloud (APIs y servicios → Biblioteca) y vuelve a intentar."
    if e.status_code == 403:
        return "La cuenta de Google conectada no tiene permiso de edición en el libro. Compártelo con ella como Editor."
    if e.status_code == 404:
        return "No encontré el libro: revisa el enlace del Google Sheets."
    return f"Google Sheets respondió con un error ({e.status_code})."


# ---------------------------------------------------------------- utilidades


def _a1(titulo: str) -> str:
    return "'" + titulo.replace("'", "''") + "'"


def _letra(n: int) -> str:
    """1 → A, 27 → AA."""
    s = ""
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def _plano(v) -> str:
    s = unicodedata.normalize("NFD", str(v if v is not None else "")).encode("ascii", "ignore").decode()
    return " ".join(s.upper().split())


def _numero(v) -> float:
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    s = "".join(c for c in str(v or "") if c.isdigit() or c in ".,-").replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return 0.0


def _fecha_texto(iso: str) -> str:
    try:
        d = date.fromisoformat(iso)
    except (TypeError, ValueError):
        d = date.today()
    return d.strftime("%d/%m/%Y")


# ---------------------------------------------------------------- operaciones


def probar(creds: Credentials, libro_id: str) -> str:
    try:
        meta = _servicio(creds).get(spreadsheetId=libro_id, fields="properties.title,sheets.properties.title").execute()
    except HttpError as e:
        raise ErrorHoja(_explicar(e)) from e
    titulos = {s["properties"]["title"] for s in meta.get("sheets", [])}
    faltan = [h for h in (HOJA_GASTOS, HOJA_INGRESOS) if h not in titulos]
    if faltan:
        raise ErrorHoja("No encuentro la hoja: " + ", ".join(faltan))
    return meta["properties"]["title"]


def escribir(creds: Credentials, libro_id: str, tx: dict, accion: str) -> tuple[str, list]:
    """Crea, actualiza o borra el registro en el libro. Devuelve (mensaje, cambios en la hoja del grado)."""
    try:
        return _escribir(_servicio(creds), libro_id, tx, accion)
    except HttpError as e:
        raise ErrorHoja(_explicar(e)) from e


def _escribir(hojas, libro_id: str, tx: dict, accion: str) -> tuple[str, list]:
    valores = hojas.values()
    nombre = HOJA_GASTOS if tx["tipo"] == "gasto" else HOJA_INGRESOS
    h = _a1(nombre)

    # Columna «ID APP»: se crea al final de la fila de títulos si aún no existe
    titulos = (valores.get(spreadsheetId=libro_id, range=f"{h}!1:1").execute().get("values") or [[]])[0]
    if COLUMNA_ID in titulos:
        col_id = titulos.index(COLUMNA_ID) + 1
    else:
        col_id = len(titulos) + 1
        valores.update(spreadsheetId=libro_id, range=f"{h}!{_letra(col_id)}1", valueInputOption="RAW",
                       body={"values": [[COLUMNA_ID]]}).execute()
    letra_id = _letra(col_id)
    ids = valores.get(spreadsheetId=libro_id, range=f"{h}!{letra_id}2:{letra_id}").execute().get("values") or []
    fila = next((i + 2 for i, v in enumerate(ids) if v and str(v[0]) == tx["id"]), 0)

    # Una corrección o un borrado primero deshace lo que se sumó en la hoja del grado
    if accion != "crear" or fila:
        _deshacer(valores, libro_id, tx.get("cambiosHoja") or [])

    if accion == "eliminar":
        if fila:
            valores.clear(spreadsheetId=libro_id, range=f"{h}!A{fila}:{letra_id}{fila}").execute()
        return "Borrado de la hoja", []

    if not fila:
        usadas = valores.get(spreadsheetId=libro_id, range=f"{h}!A1:D").execute().get("values") or []
        fila = len(usadas) + 1
    dia = _fecha_texto(tx.get("fecha"))
    if tx["tipo"] == "gasto":
        datos = [[tx.get("concepto", "") + (f" · S/ {tx['monto']:g} (en planilla)" if tx.get("docente") else ""),
                  "" if tx.get("docente") else tx["monto"], dia]]
        rango = f"{h}!A{fila}:C{fila}"
    else:
        meses = ", ".join(tx.get("meses") or []).upper()
        alumno = (tx.get("alumno") or tx.get("concepto") or "").upper()
        datos = [[dia, alumno, tx.get("metodoPago", ""), tx["monto"], (tx.get("grado") or "").strip(), meses]]
        rango = f"{h}!A{fila}:F{fila}"
    valores.batchUpdate(spreadsheetId=libro_id, body={"valueInputOption": "USER_ENTERED", "data": [
        {"range": rango, "values": datos},
        {"range": f"{h}!{letra_id}{fila}", "values": [[tx["id"]]]},
    ]}).execute()

    mensaje, cambios = f"Anotado en {nombre}, fila {fila}", []
    if tx["tipo"] == "gasto" and tx.get("docente") and tx.get("meses"):
        cambios, aviso = _anotar_docente(valores, libro_id, tx)
        mensaje += f" · {aviso}" if aviso else " y en la planilla de docentes"
    if tx["tipo"] == "ingreso" and tx.get("grado") and tx.get("alumno") and tx.get("meses"):
        cambios, aviso = _anotar_grado(valores, libro_id, tx, dia)
        mensaje += f" · {aviso}" if aviso else f" y en {tx['grado'].strip()}"
    return mensaje, cambios


def _anotar_grado(valores, libro_id: str, tx: dict, dia: str) -> tuple[list, str]:
    hoja = tx["grado"]
    h = _a1(hoja)
    try:
        datos = valores.get(spreadsheetId=libro_id, range=f"{h}!A1:AZ400", valueRenderOption="UNFORMATTED_VALUE").execute().get("values") or []
    except HttpError:
        return [], f"no encontré la hoja del grado {hoja.strip()}"
    cab, col_nombre = next(((i, j) for i, f in enumerate(datos[:6]) for j, v in enumerate(f) if _plano(v) == "ALUMNO"), (None, None))
    if cab is None:
        return [], "la hoja del grado no tiene la columna ALUMNO"
    buscado = _plano(tx["alumno"])
    fila = next((i for i in range(cab + 1, len(datos)) if col_nombre < len(datos[i]) and _plano(datos[i][col_nombre]) == buscado), None)
    if fila is None:
        return [], f"no encontré a {tx['alumno']} en {hoja.strip()}"

    titulos = [_plano(v) for v in datos[cab]]
    meses = tx["meses"]
    parte = round(tx["monto"] / len(meses), 2)
    cambios, escribir, faltan = [], [], []
    for mes in meses:
        nombres = MESES.get(mes, [_plano(mes)])
        col = next((j for j, t in enumerate(titulos) if t in nombres), None)
        if col is None:
            faltan.append(mes)
            continue
        actual = datos[fila][col] if col < len(datos[fila]) else ""
        escribir.append({"range": f"{h}!{_letra(col + 1)}{fila + 1}", "values": [[round(_numero(actual) + parte, 2)]]})
        cambios.append({"h": hoja, "f": fila + 1, "c": col + 1, "m": parte})
        junto = datos[fila][col + 1] if col + 1 < len(datos[fila]) else ""
        if col + 1 < len(titulos) and titulos[col + 1] == "FECHA" and junto in ("", None):
            escribir.append({"range": f"{h}!{_letra(col + 2)}{fila + 1}", "values": [[dia]]})
            cambios.append({"h": hoja, "f": fila + 1, "c": col + 2, "fecha": True})
    if escribir:
        valores.batchUpdate(spreadsheetId=libro_id, body={"valueInputOption": "USER_ENTERED", "data": escribir}).execute()
    return cambios, (f"no encontré la columna de {', '.join(faltan)}" if faltan else "")


def _anotar_docente(valores, libro_id: str, tx: dict) -> tuple[list, str]:
    """Suma el pago en la casilla del docente y del mes; si el docente no está, lo agrega en una fila libre."""
    h = _a1(HOJA_GASTOS)
    datos = valores.get(spreadsheetId=libro_id, range=f"{h}!A1:AZ80", valueRenderOption="UNFORMATTED_VALUE").execute().get("values") or []
    titulos = [_plano(v) for v in (datos[0] if datos else [])]
    col = next((j for j, t in enumerate(titulos) if t.startswith("DOCENTE")), None)
    if col is None:
        return [], "no encontré la planilla de docentes (columna «DOCENTE / PERSONAL»)"
    celda = lambda i, j: datos[i][j] if i < len(datos) and j < len(datos[i]) else ""  # noqa: E731
    buscado, fila, libre = _plano(tx["docente"]), None, None
    for i in range(1, 80):
        nombre = _plano(celda(i, col))
        if "TOTAL" in nombre:
            break
        if nombre == buscado:
            fila = i
            break
        if not nombre and libre is None:
            libre = i
    escribir = []
    if fila is None:
        if libre is None:
            return [], "la planilla no tiene filas libres para un docente nuevo"
        fila = libre
        escribir.append({"range": f"{h}!{_letra(col + 1)}{fila + 1}", "values": [[tx["docente"].upper()]]})
    meses = tx["meses"]
    parte = round(tx["monto"] / len(meses), 2)
    cambios, faltan = [], []
    for mes in meses:
        nombres = MESES.get(mes, [_plano(mes)])
        c = next((j for j in range(col + 1, len(titulos)) if titulos[j] in nombres), None)
        if c is None:
            faltan.append(mes)
            continue
        escribir.append({"range": f"{h}!{_letra(c + 1)}{fila + 1}", "values": [[round(_numero(celda(fila, c)) + parte, 2)]]})
        cambios.append({"h": HOJA_GASTOS, "f": fila + 1, "c": c + 1, "m": parte})
    if escribir:
        valores.batchUpdate(spreadsheetId=libro_id, body={"valueInputOption": "USER_ENTERED", "data": escribir}).execute()
    return cambios, (f"no encontré la columna de {', '.join(faltan)}" if faltan else "")


def _deshacer(valores, libro_id: str, cambios: list) -> None:
    if not cambios:
        return
    rangos = [f"{_a1(x['h'])}!{_letra(x['c'])}{x['f']}" for x in cambios]
    leidos = valores.batchGet(spreadsheetId=libro_id, ranges=rangos, valueRenderOption="UNFORMATTED_VALUE").execute().get("valueRanges", [])
    datos = []
    for x, rango, leido in zip(cambios, rangos, leidos):
        if x.get("fecha"):
            datos.append({"range": rango, "values": [[""]]})
            continue
        actual = (leido.get("values") or [[0]])[0][0]
        resto = round(_numero(actual) - x["m"], 2)
        datos.append({"range": rango, "values": [[resto if resto > 0 else ""]]})
    valores.batchUpdate(spreadsheetId=libro_id, body={"valueInputOption": "USER_ENTERED", "data": datos}).execute()
