"""Finanzas personales de Paulo: lee la hoja de Google «FINANZAS PAULO» y arma el reporte de Lucía.

Pestañas que se leen (solo lectura, nunca se escribe):
  · Registro      → Fecha | Tipo de gasto | Monto (S/)         (desde la fila 4)
  · Ingresos      → Fecha | Fuente | Monto (S/) | Nota         (desde la fila 4)
  · Presupuestos  → Categoría | Presupuesto mensual (S/)       (desde la fila 4)
  · Ahorro        → saldo total, meta del año, depositado/retirado del mes
Si no hay conexión con Google, se usa la última copia guardada (finvital_datos.json).
"""

from __future__ import annotations

import os
import re
from datetime import date, timedelta

HOJA_ID = os.environ.get("FINANZAS_PAULO_ID", "1DHoWcgjsVakuHBxFx6VH2OZFaFmNsFWPjckiFuCbg24")


def _num(v) -> float | None:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^0-9.,\-]", "", str(v)).replace(",", "")
    try:
        return float(s) if s not in ("", "-", ".") else None
    except ValueError:
        return None


def _fecha(v) -> str | None:
    s = str(v or "").strip()
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", s)
    if m:
        try:
            return date(int(m[3]), int(m[2]), int(m[1])).isoformat()
        except ValueError:
            return None
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    return s[:10] if m else None


def leer_hoja(creds, hoja_id: str = HOJA_ID) -> dict:
    """Lee las pestañas con la API de Sheets. Lanza excepción si no se puede."""
    from googleapiclient.discovery import build
    api = build("sheets", "v4", credentials=creds, cache_discovery=False).spreadsheets()
    rangos = ["Registro!A4:C", "Ingresos!A4:D", "Presupuestos!A4:B", "Ahorro!A1:J12"]
    res = api.values().batchGet(spreadsheetId=hoja_id, ranges=rangos).execute()
    vals = [r.get("values", []) for r in res.get("valueRanges", [])]
    return _armar(vals, "hoja")


# gid de cada pestaña (para leer la hoja compartida «cualquiera con el enlace» sin iniciar sesión)
GIDS = {"Registro": "1756516549", "Ingresos": "900300", "Presupuestos": "900400", "Ahorro": "900200"}


def leer_publica(hoja_id: str = HOJA_ID) -> dict:
    """Lee la hoja como CSV público (sirve si está compartida como «cualquiera con el enlace»)."""
    import csv
    import io

    import requests
    vals = []
    for nombre, desde, hasta in (("Registro", 3, None), ("Ingresos", 3, None), ("Presupuestos", 3, None), ("Ahorro", 0, 12)):
        gid = os.environ.get(f"FINANZAS_PAULO_GID_{nombre.upper()}", GIDS[nombre])
        r = requests.get(f"https://docs.google.com/spreadsheets/d/{hoja_id}/export",
                         params={"format": "csv", "gid": gid}, timeout=25)
        if r.status_code != 200 or "text/csv" not in r.headers.get("Content-Type", ""):
            raise RuntimeError(f"La hoja no está pública o no existe la pestaña {nombre} ({r.status_code})")
        filas = list(csv.reader(io.StringIO(r.content.decode("utf-8"))))
        vals.append(filas[desde:hasta])
    return _armar(vals, "hoja")


def _armar(vals: list, fuente: str) -> dict:
    vals = list(vals) + [[]] * (4 - len(vals))
    gastos, ingresos, presupuestos = [], [], {}
    for f in vals[0]:
        f = list(f) + [""] * 3
        d, m = _fecha(f[0]), _num(f[2])
        if d and m:
            gastos.append({"fecha": d, "categoria": str(f[1]).strip() or "Otros", "monto": m})
    for f in vals[1]:
        f = list(f) + [""] * 4
        d, m = _fecha(f[0]), _num(f[2])
        if d and m:
            ingresos.append({"fecha": d, "fuente": str(f[1]).strip() or "Ingreso", "monto": m})
    for f in vals[2]:
        f = list(f) + [""] * 2
        p = _num(f[1])
        if str(f[0]).strip() and p:
            presupuestos[str(f[0]).strip()] = p
    ahorro = {}
    filas = vals[3]
    for i, f in enumerate(filas):
        for j, c in enumerate(f):
            t = str(c)
            if t.startswith("Saldo total"):
                ahorro["saldo"] = _num(t.split(":", 1)[1].split("·")[0]) if ":" in t else None
            elif t.strip() == "Meta del año (S/)" and j + 1 < len(f):
                ahorro["meta"] = _num(f[j + 1])
            elif t.strip() == "DEPOSITADO ESTE MES" and i + 1 < len(filas):
                sig = list(filas[i + 1]) + [""] * 5
                ahorro["depositado_mes"], ahorro["retirado_mes"] = _num(sig[0]), _num(sig[2])
    return {"gastos": gastos, "ingresos": ingresos, "presupuestos": presupuestos, "ahorro": ahorro, "fuente": fuente}


def _dinero(v: float) -> str:
    return ("−" if v < 0 else "") + f"S/ {abs(v):,.2f}"


def reporte(datos: dict, hoy: date) -> dict:
    """Reporte de Lucía, solo con las finanzas personales."""
    mes = hoy.strftime("%Y-%m")
    previo = (hoy.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
    gastos, ingresos = datos.get("gastos", []), datos.get("ingresos", [])
    pres, ahorro = datos.get("presupuestos", {}), datos.get("ahorro", {})

    def suma(lista, m):
        return sum(x["monto"] for x in lista if x["fecha"][:7] == m)
    gas, gas_p = suma(gastos, mes), suma(gastos, previo)
    ing = suma(ingresos, mes)
    cats: dict[str, float] = {}
    for g in gastos:
        if g["fecha"][:7] == mes:
            cats[g["categoria"]] = cats.get(g["categoria"], 0) + g["monto"]
    top = sorted(cats.items(), key=lambda x: -x[1])[:6]
    dias_mes = ((hoy.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)).day
    proy = gas / hoy.day * dias_mes if hoy.day else gas
    ultimo = max((g["fecha"] for g in gastos), default=None)

    alertas = []
    for c, p in pres.items():
        g = cats.get(c, 0)
        if g > p:
            alertas.append(f"Te pasaste del presupuesto de {c}: llevas {_dinero(g)} de {_dinero(p)}.")
        elif g >= 0.8 * p:
            alertas.append(f"Ya usaste el {round(100 * g / p)}% del presupuesto de {c} ({_dinero(g)} de {_dinero(p)}).")
    if gas_p and proy > gas_p * 1.2 and hoy.day >= 7:
        alertas.append(f"A este ritmo cerrarías el mes en {_dinero(proy)}, {round(100 * (proy / gas_p - 1))}% más que el mes pasado.")
    if ing and gas > ing:
        alertas.append(f"Este mes gastas más de lo que entra ({_dinero(gas - ing)} de diferencia).")
    if ahorro.get("retirado_mes") and ahorro.get("depositado_mes") is not None and ahorro["retirado_mes"] > ahorro["depositado_mes"]:
        alertas.append(f"Este mes sacaste {_dinero(ahorro['retirado_mes'])} del ahorro y solo depositaste {_dinero(ahorro['depositado_mes'] or 0)}.")
    if ultimo and (hoy - date.fromisoformat(ultimo)).days >= 5:
        alertas.append(f"No registras gastos desde el {ultimo}: anota los de estos días en tu hoja.")

    cifras = [{"n": _dinero(gas), "t": "gastado este mes"}, {"n": _dinero(gas_p), "t": "mes anterior"},
              {"n": _dinero(proy), "t": "proyección del mes", "mal": bool(gas_p and proy > gas_p * 1.2)}]
    if ahorro.get("saldo") is not None:
        cifras.append({"n": _dinero(ahorro["saldo"]), "t": "ahorro total"})
    elif ing:
        cifras.append({"n": _dinero(ing - gas), "t": "saldo del mes", "mal": ing - gas < 0})

    texto = [f"Finanzas personales · {mes}: gastado {_dinero(gas)} (mes anterior {_dinero(gas_p)}), "
             f"proyección al cierre {_dinero(proy)}."]
    if ing:
        texto.append(f"Ingresos del mes: {_dinero(ing)} · saldo {_dinero(ing - gas)}.")
    if top:
        texto.append("En qué se va: " + ", ".join(f"{c} {_dinero(v)}" for c, v in top))
    if pres:
        texto.append("Presupuestos: " + ", ".join(f"{c} {_dinero(cats.get(c, 0))} de {_dinero(p)}" for c, p in pres.items()))
    if ahorro.get("saldo") is not None:
        t = f"Ahorro: {_dinero(ahorro['saldo'])}"
        if ahorro.get("meta"):
            t += f" de la meta {_dinero(ahorro['meta'])} ({round(100 * ahorro['saldo'] / ahorro['meta'])}%)"
        if ahorro.get("depositado_mes") is not None:
            t += f"; este mes depositaste {_dinero(ahorro['depositado_mes'] or 0)} y retiraste {_dinero(ahorro.get('retirado_mes') or 0)}"
        texto.append(t + ".")
    texto += alertas
    origen = "Hoja «FINANZAS PAULO» (en vivo)" if datos.get("fuente") == "hoja" else \
        f"Última copia guardada de «FINANZAS PAULO» ({datos.get('generado', '¿?')}); conecta Google para verla en vivo"
    texto.append(f"Fuente: {origen}.")
    return {"ok": True, "alerta": alertas[0] if alertas else None, "alertas": alertas, "cifras": cifras,
            "top": [{"c": c, "v": round(v, 2), "pct": round(100 * v / gas) if gas else 0} for c, v in top],
            "presupuestos": [{"c": c, "p": p, "g": round(cats.get(c, 0), 2)} for c, p in pres.items()],
            "ahorro": ahorro, "origen": origen, "texto": "\n".join(texto)}
