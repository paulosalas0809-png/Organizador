"""Reporte de Luis: finanzas y movimientos diarios del colegio (Google Sheets «FINANZAS COLEGIO 2026»).

Lee, solo para mirar (nunca escribe):
  · GASTOS 2026            → TIPO DE GASTO | MONTO | FECHA
  · INGRESOS 2026 REGULAR  → FECHA | NOMBRE DEL ALUMNO | TIPO DE INGRESO | IMPORTE | GRADO | MES
  · BALANCE GENERAL        → totales del año que calcula la propia hoja
Las filas con tipo de ingreso «AJUSTE» (encuadres de balance, utilidad del año anterior) no cuentan como
movimientos del día: se informan aparte para no inflar los ingresos.
"""
from __future__ import annotations

import re
from datetime import date, timedelta

LIBRO_COLEGIO = "1UsfeKZRGxz-nIKLwVwmhloaO9D4ZXXZ1RP6k3JIFOUM"
MESES = {"ene": 1, "feb": 2, "mar": 3, "abr": 4, "may": 5, "jun": 6, "jul": 7, "ago": 8, "sep": 9, "set": 9,
         "oct": 10, "nov": 11, "dic": 12}
NOMBRE_MES = ["", "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre",
              "octubre", "noviembre", "diciembre"]
DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]


def _num(v) -> float | None:
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^0-9.,\-]", "", str(v or ""))
    if not s:
        return None
    if "," in s and "." in s:
        s = s.replace(",", "")
    elif "," in s:
        s = s.replace(",", ".") if len(s.split(",")[-1]) == 2 else s.replace(",", "")
    try:
        return float(s)
    except ValueError:
        return None


def _fecha(v, anio: int = 2026) -> date | None:
    """Acepta número de serie de Sheets, «4-dic», «30/6/2026» (día/mes) o «3/27/2026» (mes/día)."""
    if isinstance(v, (int, float)) and 30000 < v < 80000:
        return date(1899, 12, 30) + timedelta(days=int(v))
    s = str(v or "").strip().lower()
    m = re.match(r"^(\d{1,2})[-\s/.]([a-záé]{3})", s)
    if m and m[2][:3] in MESES:
        try:
            return date(anio, MESES[m[2][:3]], int(m[1]))
        except ValueError:
            return None
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{2,4})$", s)
    if m:
        a, b, y = int(m[1]), int(m[2]), int(m[3])
        y = y + 2000 if y < 100 else y
        d, mes = (b, a) if b > 12 else (a, b)      # si el segundo número pasa de 12, viene como mes/día
        try:
            return date(y, mes, d)
        except ValueError:
            return None
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return date(int(m[1]), int(m[2]), int(m[3]))
    return None


def leer(creds, libro_id: str = LIBRO_COLEGIO) -> dict:
    from googleapiclient.discovery import build
    api = build("sheets", "v4", credentials=creds, cache_discovery=False).spreadsheets()
    rangos = ["'GASTOS 2026'!A2:C", "'INGRESOS 2026 REGULAR'!A2:F", "'BALANCE GENERAL'!A4:M5"]
    res = api.values().batchGet(spreadsheetId=libro_id, ranges=rangos, valueRenderOption="UNFORMATTED_VALUE",
                                dateTimeRenderOption="SERIAL_NUMBER").execute()
    vals = [r.get("values", []) for r in res.get("valueRanges", [])]
    return armar(vals)


def leer_publico(libro_id: str = LIBRO_COLEGIO) -> dict:
    """Lee la hoja sin iniciar sesión: basta con que esté compartida como «cualquier persona con el enlace»."""
    import io

    import openpyxl

    from .colegio_excel import descargar
    contenido = descargar(f"https://docs.google.com/spreadsheets/d/{libro_id}/edit")
    libro = openpyxl.load_workbook(io.BytesIO(contenido), read_only=True, data_only=True)
    nombres = {n.strip().upper(): n for n in libro.sheetnames}

    def filas(hoja, desde, hasta, cols):
        h = nombres.get(hoja)
        if h is None:
            return []
        salida = []
        for f in libro[h].iter_rows(min_row=desde, max_row=hasta, max_col=cols, values_only=True):
            f = ["" if v is None else v for v in f]
            while f and f[-1] == "":
                f.pop()
            salida.append(f)
        while salida and not salida[-1]:
            salida.pop()
        return salida
    return armar([filas("GASTOS 2026", 2, None, 3), filas("INGRESOS 2026 REGULAR", 2, None, 6), filas("BALANCE GENERAL", 4, 5, 13)])


def armar(vals: list) -> dict:
    gastos, ingresos, ajustes = [], [], []
    previo = None                       # una fila sin fecha es del mismo día que la anterior
    for f in vals[0] if vals else []:
        f = list(f) + [None] * 3
        monto, dia = _num(f[1]), _fecha(f[2])
        dia = dia or (previo if monto and str(f[0] or "").strip() else None)
        previo = dia or previo
        if monto and dia and str(f[0] or "").strip():
            gastos.append({"fecha": dia, "concepto": " ".join(str(f[0]).split()), "monto": monto})
    previo = None
    for f in vals[1] if len(vals) > 1 else []:
        f = list(f) + [None] * 6
        monto, dia = _num(f[3]), _fecha(f[0])
        dia = dia or (previo if monto else None)
        previo = dia or previo
        if not (monto and dia):
            continue
        mov = {"fecha": dia, "alumno": " ".join(str(f[1] or "").split()).title(), "medio": str(f[2] or "").strip().upper(),
               "grado": " ".join(str(f[4] or "").split()), "monto": monto}
        (ajustes if mov["medio"] == "AJUSTE" else ingresos).append(mov)
    balance = {}
    if len(vals) > 2 and len(vals[2]) >= 2:
        titulos, valores = vals[2][0], vals[2][1]
        for i, t in enumerate(titulos):
            if str(t).strip() and i < len(valores):
                balance[str(t).strip().upper()] = valores[i]
    return {"gastos": gastos, "ingresos": ingresos, "ajustes": ajustes, "balance": balance, "fuente": "hoja"}


def _s(v: float) -> str:
    return f"S/ {v:,.2f}"


def _dia(d: date) -> str:
    return f"{DIAS[d.weekday()]} {d.day:02d}/{d.month:02d}"


def reporte(datos: dict, hoy: date) -> dict:
    gastos, ingresos, ajustes = datos.get("gastos", []), datos.get("ingresos", []), datos.get("ajustes", [])
    if not gastos and not ingresos:
        return {"ok": False, "cifras": [], "alertas": [], "texto": "La hoja del colegio no tiene movimientos legibles."}

    def entre(lista, desde, hasta):
        return [x for x in lista if desde <= x["fecha"] <= hasta]

    def total(lista):
        return round(sum(x["monto"] for x in lista), 2)

    ultimo = max((x["fecha"] for x in gastos + ingresos if x["fecha"] <= hoy), default=hoy)
    # «Día analizado»: hoy si ya hay registros; si no, el último día con movimientos
    dia = hoy if any(x["fecha"] == hoy for x in gastos + ingresos) else ultimo
    g_dia, i_dia = entre(gastos, dia, dia), entre(ingresos, dia, dia)
    ini_sem = hoy - timedelta(days=6)
    g_sem, i_sem = entre(gastos, ini_sem, hoy), entre(ingresos, ini_sem, hoy)
    ini_mes = hoy.replace(day=1)
    fin_prev = ini_mes - timedelta(days=1)
    ini_prev = fin_prev.replace(day=1)
    corte_prev = min(fin_prev, ini_prev.replace(day=min(hoy.day, fin_prev.day)))
    g_mes, i_mes = entre(gastos, ini_mes, hoy), entre(ingresos, ini_mes, hoy)
    g_prev, i_prev = entre(gastos, ini_prev, corte_prev), entre(ingresos, ini_prev, corte_prev)
    # gasto diario normal: promedio de los días con gastos en los 30 días previos (sin planillas grandes)
    previos = [x for x in entre(gastos, hoy - timedelta(days=30), dia - timedelta(days=1)) if x["monto"] < 5000]
    dias_prev = len({x["fecha"] for x in previos}) or 1
    prom_dia = total(previos) / dias_prev

    por_concepto: dict[str, float] = {}
    for x in g_mes:
        c = x["concepto"].strip().lower()
        por_concepto[c] = por_concepto.get(c, 0) + x["monto"]
    top = sorted(por_concepto.items(), key=lambda t: -t[1])[:6]
    gm = total(g_mes)

    alertas = []
    neto_mes = total(i_mes) - gm
    if g_mes and neto_mes < 0:
        alertas.append(f"En lo que va de {NOMBRE_MES[hoy.month]} salió más de lo que entró: {_s(-neto_mes)} de diferencia.")
    if g_dia and prom_dia and total(g_dia) > 2 * prom_dia and total(g_dia) - prom_dia > 100:
        alertas.append(f"El {_dia(dia)} se gastó {_s(total(g_dia))}, más del doble de un día normal ({_s(prom_dia)}).")
    sin_registro = (hoy - ultimo).days
    if sin_registro >= 2:
        alertas.append(f"No hay movimientos registrados desde el {_dia(ultimo)}: faltan {sin_registro} días por anotar.")
    grandes = sorted([x for x in g_sem if x["monto"] >= 500], key=lambda x: -x["monto"])[:3]
    aj = entre(ajustes, ini_mes, hoy)
    if aj:
        alertas.append(f"Este mes hay {len(aj)} ajustes contables ({_s(total(aj))}) en ingresos; no los cuento como cobros.")

    if g_mes and not any(x["monto"] >= 5000 for x in g_mes) and hoy.day < 28:
        alertas.append("Ojo: la planilla de sueldos se anota al cierre del mes; hasta entonces el resultado del mes se ve mejor de lo que será.")
    bal = datos.get("balance", {})
    def b(k):
        v = _num(bal.get(k))
        return v
    cifras = [{"n": _s(total(i_mes)), "t": f"cobrado en {NOMBRE_MES[hoy.month]}"},
              {"n": _s(gm), "t": f"gastado en {NOMBRE_MES[hoy.month]}"},
              {"n": _s(neto_mes), "t": "resultado del mes", "mal": neto_mes < 0}]
    if b("RESULTADO NETO") is not None:
        cifras.append({"n": _s(b("RESULTADO NETO")), "t": "resultado del año", "mal": b("RESULTADO NETO") < 0})

    movs = [{"t": "gasto", "c": x["concepto"], "v": x["monto"]} for x in g_dia] + \
           [{"t": "ingreso", "c": f"{x['alumno']}{' · ' + x['grado'] if x['grado'] else ''} ({x['medio'].lower()})", "v": x["monto"]} for x in i_dia]
    texto = [f"Finanzas del colegio · día {_dia(dia)}{' (hoy)' if dia == hoy else ' (último día con registros)'}: "
             f"entró {_s(total(i_dia))} ({len(i_dia)} {'pago' if len(i_dia) == 1 else 'pagos'}) y salió {_s(total(g_dia))} ({len(g_dia)} {'gasto' if len(g_dia) == 1 else 'gastos'})."]
    if movs:
        texto.append("Movimientos de ese día: " + "; ".join(f"{'+' if m['t'] == 'ingreso' else '−'}{_s(m['v'])} {m['c']}" for m in movs[:25]))
    texto.append(f"Últimos 7 días ({_dia(ini_sem)} al {_dia(hoy)}): cobrado {_s(total(i_sem))}, gastado {_s(total(g_sem))}, "
                 f"neto {_s(total(i_sem) - total(g_sem))}. Gasto diario normal: {_s(prom_dia)}.")
    texto.append(f"Mes de {NOMBRE_MES[hoy.month]} al día {hoy.day}: cobrado {_s(total(i_mes))}, gastado {_s(gm)}, resultado {_s(neto_mes)}. "
                 f"Mismo tramo de {NOMBRE_MES[ini_prev.month]}: cobrado {_s(total(i_prev))}, gastado {_s(total(g_prev))}.")
    if top:
        texto.append("En qué se fue el dinero este mes: " + ", ".join(f"{c} {_s(v)}" for c, v in top))
    if grandes:
        texto.append("Gastos grandes de la semana: " + ", ".join(f"{x['concepto']} {_s(x['monto'])} ({_dia(x['fecha'])})" for x in grandes))
    if bal:
        partes = [f"{k.capitalize()}: {bal[k] if isinstance(bal[k], str) else _s(_num(bal[k]) or 0)}" for k in
                  ("INGRESOS TOTALES", "EGRESOS TOTALES", "RESULTADO NETO") if k in bal]
        if "MARGEN NETO" in bal:
            mg = bal["MARGEN NETO"]
            partes.append(f"margen {mg if isinstance(mg, str) else f'{100 * float(mg):.1f}%'}")
        if "MESES CON PÉRDIDA" in bal:
            partes.append(f"meses con pérdida: {bal['MESES CON PÉRDIDA']}")
        texto.append("Balance del año (hoja BALANCE GENERAL): " + " · ".join(partes) + ".")
    texto += alertas
    texto.append("Fuente: Google Sheets «FINANZAS COLEGIO 2026» (en vivo), pestañas GASTOS 2026, INGRESOS 2026 REGULAR y BALANCE GENERAL.")
    return {"ok": True, "alerta": alertas[0] if alertas else None, "alertas": alertas, "cifras": cifras,
            "dia": _dia(dia), "movimientos": movs[:40],
            "top": [{"c": c, "v": round(v, 2), "pct": round(100 * v / gm) if gm else 0} for c, v in top],
            "semana": {"ingresos": total(i_sem), "gastos": total(g_sem)},
            "origen": "Google Sheets «FINANZAS COLEGIO 2026» (en vivo)", "texto": "\n".join(texto)}
