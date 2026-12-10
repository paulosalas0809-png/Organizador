"""«Mi ciudad»: hábitos y misiones que dan XP y monedas, rachas con escudo, logros, tienda y una ciudad que crece.

Se guarda en CARPETA_DATOS/juego.json. Lo usan la sección «Ciudad» de Orga, el conector de Claude (MCP)
y los premios automáticos por actividad real (tareas completadas, bloques de estudio, enfoque, agenda).

Ideas tomadas de la investigación sobre hábitos:
- Planes «si… entonces…» / apilar hábitos: cada hábito tiene un «cuándo» (después de…).
- Versión mínima para días difíciles: cuenta para la racha con la mitad de premio.
- Fallar un día casi no afecta al hábito: el escudo protege la racha y la «fuerza» baja de a poco, no a cero.
- Sin castigos: nunca se pierden XP por fallar.
"""

from __future__ import annotations

import json
import random
import threading
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path

from . import aprende

_candado = threading.RLock()

CATEGORIAS = {
    "aprendizaje": {"nombre": "Inteligencia y aprendizaje", "corto": "Aprendizaje", "icono": "📚", "edificio": "Biblioteca"},
    "fisico": {"nombre": "Físico", "corto": "Físico", "icono": "💪", "edificio": "Gimnasio"},
    "disciplina": {"nombre": "Disciplina", "corto": "Disciplina", "icono": "🎯", "edificio": "Torre del reloj"},
    "bienestar": {"nombre": "Bienestar emocional", "corto": "Bienestar", "icono": "🌿", "edificio": "Jardín"},
    "social": {"nombre": "Habilidades sociales", "corto": "Social", "icono": "🤝", "edificio": "Café"},
    "finanzas": {"nombre": "Finanzas", "corto": "Finanzas", "icono": "💰", "edificio": "Banco"},
}
DIFICULTAD = {"facil": (10, 5), "media": (20, 10), "dificil": (30, 15)}          # hábito: (xp, monedas)
DIF_MISION = {"facil": (15, 10), "media": (25, 15), "dificil": (40, 25)}
NOMBRE_DIF = {"facil": "Fácil", "media": "Media", "dificil": "Difícil"}
UMBRAL_EDIFICIO = [20, 120, 350, 800, 1600, 3000]                               # XP de la categoría para nivel 1..6
DIAS = ["lun", "mar", "mie", "jue", "vie", "sab", "dom"]
DIAS_LARGOS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MAX_ESCUDOS = 3
MAX_ENFOQUE_DIA = 8

TIENDA = {
    "escudo": {"nombre": "Escudo de racha", "costo": 60, "max": MAX_ESCUDOS, "icono": "🛡️",
               "desc": "Si fallas un día, protege tu racha automáticamente al volver a marcar."},
    "arbol": {"nombre": "Árbol", "costo": 25, "max": 8, "icono": "🌳", "desc": "Sombra para tu ciudad."},
    "flores": {"nombre": "Macetero de flores", "costo": 20, "max": 6, "icono": "🌷", "desc": "Color en las calles."},
    "farol": {"nombre": "Farol", "costo": 20, "max": 6, "icono": "🏮", "desc": "Ilumina la ciudad de noche."},
    "banca": {"nombre": "Banca", "costo": 30, "max": 4, "icono": "🪑", "desc": "Para descansar en la plaza."},
    "fuente": {"nombre": "Fuente", "costo": 120, "max": 1, "icono": "⛲", "desc": "El centro de la plaza."},
    "estatua": {"nombre": "Estatua", "costo": 200, "max": 1, "icono": "🗿", "desc": "Un monumento a tu constancia."},
}

# Misiones sugeridas: cada día salen 3 distintas
MISIONES_BANCO = [
    ("disciplina", "media", "Completa un bloque de concentración de 25 minutos", "Un temporizador, una sola tarea y el celular en otra habitación. Después, 5 minutos de descanso."),
    ("bienestar", "media", "Sin pantallas en la cama", "La última media hora antes de dormir, el celular fuera de la cama."),
    ("social", "facil", "Escribe a alguien con quien hace tiempo no hablas", "Un mensaje corto basta: «me acordé de ti»."),
    ("fisico", "facil", "Camina 15 minutos", "Mejor si es después de comer."),
    ("aprendizaje", "media", "Explica un tema en voz alta sin mirar", "Técnica Feynman: donde te trabas, ahí está lo que falta repasar."),
    ("finanzas", "facil", "Anota todos tus gastos de hoy", "Hasta el más pequeño. Los gastos hormiga se esconden."),
    ("disciplina", "facil", "Ordena tu escritorio 5 minutos", "Un lugar despejado ayuda a empezar."),
    ("bienestar", "facil", "Escribe 3 cosas que salieron bien hoy", "Cortas y concretas."),
    ("fisico", "media", "20 minutos de ejercicio", "Lo que te guste: correr, pesas, bailar o estiramientos."),
    ("aprendizaje", "facil", "Lee 10 páginas", "De un libro, no del celular."),
    ("disciplina", "dificil", "Haz primero tu tarea más difícil", "«Come la rana» antes del mediodía."),
    ("social", "media", "Agradece a alguien en persona", "Di exactamente qué te ayudó."),
    ("finanzas", "media", "Revisa una suscripción o gasto fijo", "¿Lo sigues usando? ¿Hay algo más barato?"),
    ("bienestar", "facil", "Toma 8 vasos de agua", "Empieza con uno al despertar."),
    ("aprendizaje", "dificil", "Resuelve 5 ejercicios tipo examen", "Mezcla temas distintos, sin mirar la solución."),
    ("fisico", "facil", "Estírate 5 minutos", "Cuello, espalda y piernas."),
    ("disciplina", "media", "Planifica mañana antes de dormir", "Escribe las 3 cosas más importantes."),
    ("bienestar", "media", "Una hora sin redes sociales", "Silencia notificaciones y haz otra cosa."),
    ("social", "facil", "Llama a un familiar", "Aunque sean 5 minutos."),
    ("finanzas", "facil", "Separa algo para ahorrar hoy", "Aunque sea poco: lo importante es el hábito."),
]

LOGROS = [
    ("primer_paso", "Primer paso", "Marca tu primer hábito.", "🌱", "habitos", 1, 10),
    ("racha_7", "Una semana", "Racha de 7 en un hábito.", "🔥", "mejor_racha", 7, 30),
    ("racha_30", "Un mes entero", "Racha de 30 en un hábito.", "🏅", "mejor_racha", 30, 100),
    ("racha_66", "Piloto automático", "Racha de 66: el hábito ya es automático.", "🧠", "mejor_racha", 66, 250),
    ("habitos_100", "Cien veces", "100 hábitos marcados.", "💯", "habitos", 100, 80),
    ("nivel_5", "Nivel 5", "Llega al nivel 5.", "⭐", "nivel", 5, 50),
    ("nivel_10", "Nivel 10", "Llega al nivel 10.", "🌟", "nivel", 10, 150),
    ("tareas_10", "Cumplidor", "Completa 10 tareas de Google Tasks.", "✅", "tarea", 10, 30),
    ("tareas_50", "Máquina de tareas", "Completa 50 tareas.", "🚀", "tarea", 50, 100),
    ("estudio_10h", "10 horas de estudio", "Marca 10 horas de bloques de estudio hechos.", "📖", "minutos_estudio", 600, 60),
    ("estudio_50h", "50 horas de estudio", "Marca 50 horas de estudio.", "🎓", "minutos_estudio", 3000, 200),
    ("enfoque_20", "Mente enfocada", "Termina 20 bloques de enfoque.", "⏱️", "enfoque", 20, 50),
    ("misiones_10", "Aventurero", "Completa 10 misiones.", "🗺️", "mision", 10, 40),
    ("curioso", "Curioso", "Lee 7 píldoras de «Aprende hoy».", "💡", "pildora", 7, 30),
    ("sabio", "Sabio", "5 cuestionarios perfectos.", "🦉", "quiz_perfecto", 5, 60),
    ("arquitecto", "Arquitecto", "Sube un edificio a nivel 3.", "🏗️", "edificio_max", 3, 50),
    ("ciudad_viva", "Ciudad viva", "Construye los 6 edificios.", "🏙️", "edificios", 6, 120),
    ("ahorrador", "Buen ahorrador", "Junta 500 monedas en total.", "🪙", "monedas_ganadas", 500, 50),
]


class ErrorJuego(ValueError):
    """Dato no válido, explicado en lenguaje simple."""


def _id() -> str:
    return uuid.uuid4().hex[:8]


def _plano(t: str) -> str:
    return (str(t or "").strip().lower().replace("á", "a").replace("é", "e").replace("í", "i")
            .replace("ó", "o").replace("ú", "u"))


def nivel_de(xp: int) -> tuple[int, int, int]:
    """(nivel, xp dentro del nivel, xp que pide el nivel). Cada nivel pide 50 XP más que el anterior."""
    nivel, pide = 1, 100
    while xp >= pide:
        xp -= pide
        nivel += 1
        pide = 100 + 50 * (nivel - 1)
    return nivel, xp, pide


def nivel_edificio(xp: int) -> int:
    return sum(1 for u in UMBRAL_EDIFICIO if xp >= u)


def categoria(texto, defecto: str | None = "disciplina") -> str:
    t = _plano(texto)
    if not t:
        if defecto:
            return defecto
        raise ErrorJuego("Falta la categoría.")
    for k, c in CATEGORIAS.items():
        if t in (k, _plano(c["nombre"]), _plano(c["corto"]), _plano(c["edificio"])) or t.startswith(k[:5]):
            return k
    alias = {"estudio": "aprendizaje", "salud": "fisico", "deporte": "fisico", "gym": "fisico", "ejercicio": "fisico",
             "mente": "bienestar", "emocional": "bienestar", "dinero": "finanzas", "ahorro": "finanzas",
             "amigos": "social", "productividad": "disciplina", "inteligencia": "aprendizaje"}
    for a, k in alias.items():
        if a in t:
            return k
    raise ErrorJuego("Categoría no válida. Usa: " + ", ".join(c["corto"] for c in CATEGORIAS.values()) + ".")


def dificultad(texto, defecto="media") -> str:
    t = _plano(texto) or defecto
    t = {"easy": "facil", "medium": "media", "medio": "media", "hard": "dificil", "normal": "media"}.get(t, t)
    if t not in DIFICULTAD:
        raise ErrorJuego("La dificultad debe ser fácil, media o difícil.")
    return t


def frecuencia(valor) -> dict:
    """Acepta «diario», «3 por semana», «semana:3», «lun,mie,vie» o un dict ya armado."""
    if isinstance(valor, dict):
        tipo = valor.get("tipo")
        if tipo == "semana":
            return frecuencia(f"semana:{valor.get('veces')}")
        if tipo == "dias":
            return frecuencia(",".join(DIAS[int(d)] for d in valor.get("dias", []) if str(d).isdigit() and 0 <= int(d) < 7))
        return {"tipo": "diario"}
    t = _plano(valor)
    if not t or t in ("diario", "cada dia", "todos los dias", "diaria", "daily"):
        return {"tipo": "diario"}
    import re
    m = re.search(r"(\d)\s*(?:veces\s*)?(?:por|x|a la|/)?\s*semana", t) or re.match(r"semana\s*:\s*(\d)", t)
    if m:
        veces = int(m.group(1))
        if not 1 <= veces <= 7:
            raise ErrorJuego("Las veces por semana van de 1 a 7.")
        return {"tipo": "diario"} if veces == 7 else {"tipo": "semana", "veces": veces}
    if "entre semana" in t or "lunes a viernes" in t or "lun a vie" in t:
        return {"tipo": "dias", "dias": [0, 1, 2, 3, 4]}
    dias = []
    for parte in re.split(r"[,\s/]+|\by\b", t):
        parte = parte.strip(". ")
        if not parte:
            continue
        for i, (c, largo) in enumerate(zip(DIAS, DIAS_LARGOS)):
            if parte in (c, _plano(largo)) or (len(parte) >= 3 and _plano(largo).startswith(parte)):
                dias.append(i)
                break
        else:
            if parte in ("y", "de", "los", "cada"):
                continue
            raise ErrorJuego("No entendí la frecuencia. Usa «diario», «3 por semana» o días como «lun, mie, vie».")
    dias = sorted(set(dias))
    if not dias:
        raise ErrorJuego("No entendí la frecuencia.")
    return {"tipo": "diario"} if len(dias) == 7 else {"tipo": "dias", "dias": dias}


def texto_frecuencia(f: dict) -> str:
    if f["tipo"] == "semana":
        return f"{f['veces']} veces por semana"
    if f["tipo"] == "dias":
        return "Entre semana" if f["dias"] == [0, 1, 2, 3, 4] else ", ".join(DIAS_LARGOS[d][:3].capitalize() for d in f["dias"])
    return "Cada día"


def _toca(h: dict, d: date) -> bool:
    f = h["frecuencia"]
    return f["tipo"] != "dias" or d.weekday() in f["dias"]


def _lunes(d: date) -> date:
    return d - timedelta(days=d.weekday())


class Juego:
    def __init__(self, carpeta: Path):
        self.archivo = carpeta / "juego.json"

    # ------------------------------------------------------------ almacenamiento

    def cargar(self) -> dict:
        with _candado:
            datos = json.loads(self.archivo.read_text(encoding="utf-8")) if self.archivo.exists() else {}
        for k, v in (("habitos", []), ("misiones", []), ("recompensas", []), ("canjes", []), ("premios", {}),
                     ("historial", []), ("dias", {}), ("contadores", {}), ("logros", {}), ("decor", {}),
                     ("xp_cat", {}), ("aprende", {}), ("sugeridas", {})):
            datos.setdefault(k, v)
        for k in ("xp", "monedas", "escudos", "mejor_racha"):
            datos.setdefault(k, 0)
        for c in CATEGORIAS:
            datos["xp_cat"].setdefault(c, 0)
        return datos

    def guardar(self, datos: dict) -> None:
        with _candado:
            self.archivo.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.archivo.with_suffix(".tmp")
            tmp.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.archivo)

    def _cambiar(self, fn):
        """Carga, aplica fn(datos) -> resultado y guarda, todo con el candado (evita perder cambios)."""
        with _candado:
            datos = self.cargar()
            res = fn(datos)
            self.guardar(datos)
            return res

    # ------------------------------------------------------------ premios

    @staticmethod
    def _sumar(datos: dict, tipo: str, n: int = 1) -> None:
        datos["contadores"][tipo] = datos["contadores"].get(tipo, 0) + n

    def _premiar(self, datos: dict, ref: str, xp: int, monedas: int, cat: str, motivo: str, dia: date,
                 tipo: str, cuenta: int = 1) -> dict | None:
        if ref in datos["premios"]:
            return None
        nivel_antes = nivel_de(datos["xp"])[0]
        edif_antes = nivel_edificio(datos["xp_cat"][cat])
        datos["premios"][ref] = {"xp": xp, "monedas": monedas, "cat": cat, "fecha": dia.isoformat(), "tipo": tipo, "cuenta": cuenta}
        datos["xp"] += xp
        datos["monedas"] += monedas
        datos["xp_cat"][cat] += xp
        f = dia.isoformat()
        datos["dias"][f] = datos["dias"].get(f, 0) + xp
        self._sumar(datos, tipo, cuenta)
        self._sumar(datos, "monedas_ganadas", monedas)
        datos["historial"].append({"fecha": f, "motivo": motivo, "xp": xp, "monedas": monedas, "cat": cat})
        datos["historial"] = datos["historial"][-200:]
        res = {"xp": xp, "monedas": monedas, "motivo": motivo, "logros": []}
        nivel = nivel_de(datos["xp"])[0]
        if nivel > nivel_antes:
            res["nivel_nuevo"] = nivel
        edif = nivel_edificio(datos["xp_cat"][cat])
        if edif > edif_antes:
            res["edificio"] = {"cat": cat, "nombre": CATEGORIAS[cat]["edificio"], "nivel": edif}
        res["logros"] = self._revisar_logros(datos, dia)
        return res

    def _revocar(self, datos: dict, ref: str) -> dict | None:
        p = datos["premios"].pop(ref, None)
        if not p:
            return None
        datos["xp"] = max(0, datos["xp"] - p["xp"])
        datos["monedas"] = max(0, datos["monedas"] - p["monedas"])
        datos["xp_cat"][p["cat"]] = max(0, datos["xp_cat"][p["cat"]] - p["xp"])
        datos["dias"][p["fecha"]] = max(0, datos["dias"].get(p["fecha"], 0) - p["xp"])
        self._sumar(datos, p["tipo"], -p.get("cuenta", 1))
        self._sumar(datos, "monedas_ganadas", -p["monedas"])
        return {"xp": -p["xp"], "monedas": -p["monedas"]}

    def _stats(self, datos: dict) -> dict:
        c = dict(datos["contadores"])
        c["nivel"] = nivel_de(datos["xp"])[0]
        niveles = [nivel_edificio(datos["xp_cat"][k]) for k in CATEGORIAS]
        c["edificio_max"] = max(niveles)
        c["edificios"] = sum(1 for n in niveles if n >= 1)
        c["mejor_racha"] = datos["mejor_racha"]
        return c

    def _revisar_logros(self, datos: dict, dia: date) -> list[dict]:
        st = self._stats(datos)
        nuevos = []
        for lid, nombre, desc, icono, clave, meta, monedas in LOGROS:
            if lid not in datos["logros"] and st.get(clave, 0) >= meta:
                datos["logros"][lid] = dia.isoformat()
                datos["monedas"] += monedas
                self._sumar(datos, "monedas_ganadas", monedas)
                nuevos.append({"id": lid, "nombre": nombre, "icono": icono, "monedas": monedas})
        return nuevos

    # ------------------------------------------------------------ hábitos

    @staticmethod
    def habito(datos: dict, ref) -> dict:
        t = _plano(ref)
        if not t:
            raise ErrorJuego("Falta el hábito (id o nombre).")
        activos = [h for h in datos["habitos"] if not h.get("archivado")]
        for lista in (activos, datos["habitos"]):
            for h in lista:
                if t == h["id"] or t == _plano(h["nombre"]):
                    return h
        parecidos = [h for h in activos if t in _plano(h["nombre"])]
        if len(parecidos) == 1:
            return parecidos[0]
        raise ErrorJuego(f"No encontré el hábito «{ref}». Mira la lista con sus ids." if not parecidos
                         else f"Hay varios hábitos que coinciden con «{ref}»: " + ", ".join(h["nombre"] for h in parecidos) + ".")

    def guardar_habito(self, d: dict, hoy: date) -> tuple[dict, bool]:
        def fn(datos):
            h = self.habito(datos, d["id"]) if d.get("id") else None
            nueva = h is None
            if nueva:
                nombre = str(d.get("nombre") or "").strip()[:80]
                if not nombre:
                    raise ErrorJuego("Escribe el nombre del hábito.")
                if any(_plano(x["nombre"]) == _plano(nombre) and not x.get("archivado") for x in datos["habitos"]):
                    raise ErrorJuego(f"Ya tienes un hábito llamado «{nombre}».")
                if sum(1 for x in datos["habitos"] if not x.get("archivado")) >= 30:
                    raise ErrorJuego("Tienes 30 hábitos activos. Archiva alguno antes de crear otro.")
                h = {"id": _id(), "nombre": nombre, "categoria": "disciplina", "dificultad": "media", "frecuencia": {"tipo": "diario"},
                     "cuando": "", "minimo": "", "creado": hoy.isoformat(), "hechos": {}, "protegidos": [], "archivado": False}
                datos["habitos"].append(h)
            if d.get("nombre_nuevo") or (not nueva and d.get("nombre")):
                h["nombre"] = str(d.get("nombre_nuevo") or d["nombre"]).strip()[:80] or h["nombre"]
            if d.get("categoria") not in (None, ""):
                h["categoria"] = categoria(d["categoria"])
            if d.get("dificultad") not in (None, ""):
                h["dificultad"] = dificultad(d["dificultad"])
            if d.get("frecuencia") not in (None, ""):
                h["frecuencia"] = frecuencia(d["frecuencia"])
            for k, largo in (("cuando", 120), ("minimo", 80)):
                if k in d and d[k] is not None:
                    h[k] = str(d[k]).strip()[:largo]
            if "archivado" in d and d["archivado"] is not None:
                h["archivado"] = bool(d["archivado"])
            return dict(h), nueva
        return self._cambiar(fn)

    def borrar_habito(self, ref) -> dict:
        def fn(datos):
            h = self.habito(datos, ref)
            datos["habitos"].remove(h)
            return h
        return self._cambiar(fn)

    def _racha(self, h: dict, hoy: date, escudo_pendiente: bool = False) -> int:
        hechos, prot = h["hechos"], set(h.get("protegidos", []))
        creado = date.fromisoformat(h.get("creado", hoy.isoformat()))
        if h["frecuencia"]["tipo"] == "semana":
            veces = h["frecuencia"]["veces"]
            lunes = _lunes(hoy)
            cuenta = lambda l: sum(1 for i in range(7) if (l + timedelta(days=i)).isoformat() in hechos)  # noqa: E731
            racha = 1 if cuenta(lunes) >= veces else 0
            l, salvado = lunes - timedelta(days=7), False
            while l >= _lunes(creado) - timedelta(days=7) and racha < 400:
                if cuenta(l) >= veces:
                    racha += 1
                elif l.isoformat() in prot or (escudo_pendiente and not salvado and l == lunes - timedelta(days=7)):
                    salvado = True
                else:
                    break
                l -= timedelta(days=7)
            return racha
        racha, d, salvado = 0, hoy, False
        if _toca(h, hoy) and hoy.isoformat() not in hechos:
            d = hoy - timedelta(days=1)
        primer_fallo = True
        while d >= creado - timedelta(days=1) and racha < 1000:
            if _toca(h, d):
                f = d.isoformat()
                if d < creado and f not in hechos:
                    break
                if f in hechos:
                    racha += 1
                elif f in prot or (escudo_pendiente and primer_fallo and not salvado):
                    salvado = True
                else:
                    break
                primer_fallo = False
            d -= timedelta(days=1)
        return racha

    def _fuerza(self, h: dict, hoy: date) -> int:
        """0-100. Sube con cada día cumplido y baja de a poco al fallar (no se va a cero por un día)."""
        hechos, prot = h["hechos"], set(h.get("protegidos", []))
        creado = date.fromisoformat(h.get("creado", hoy.isoformat()))
        inicio = max(creado, hoy - timedelta(days=120))
        s = 0.0
        if h["frecuencia"]["tipo"] == "semana":
            veces = h["frecuencia"]["veces"]
            l = _lunes(inicio)
            while l <= _lunes(hoy):
                n = sum(1 for i in range(7) if (l + timedelta(days=i)).isoformat() in hechos)
                if l < _lunes(hoy) or n >= veces:
                    v = 1.0 if l.isoformat() in prot else min(1.0, n / veces)
                    s = s * 0.75 + 0.25 * v
                l += timedelta(days=7)
            return round(s * 100)
        d = inicio
        while d <= hoy:
            if _toca(h, d):
                f = d.isoformat()
                if d < hoy or f in hechos:
                    v = {"completo": 1.0, "minimo": 0.6}.get(hechos.get(f), 0.5 if f in prot else 0.0)
                    s = s * 0.93 + 0.07 * v
            d += timedelta(days=1)
        return round(s * 100)

    def _premio_habito(self, h: dict, racha: int, modo: str) -> tuple[int, int]:
        xp, mon = DIFICULTAD[h["dificultad"]]
        bono = 1 + min(0.5, 0.1 * (racha // 7))
        xp, mon = round(xp * bono), round(mon * bono)
        if modo == "minimo":
            xp, mon = max(1, xp // 2), max(1, mon // 2)
        return xp, mon

    def _usar_escudo(self, datos: dict, h: dict, dia: date) -> str | None:
        """Si justo antes hubo un fallo que rompería una racha de 2+, gasta un escudo para salvarla."""
        if datos["escudos"] <= 0:
            return None
        hechos, prot = h["hechos"], set(h.get("protegidos", []))
        if h["frecuencia"]["tipo"] == "semana":
            veces = h["frecuencia"]["veces"]
            ant = _lunes(dia) - timedelta(days=7)
            cuenta = lambda l: sum(1 for i in range(7) if (l + timedelta(days=i)).isoformat() in hechos)  # noqa: E731
            if cuenta(ant) < veces and ant.isoformat() not in prot and cuenta(ant - timedelta(days=7)) >= veces:
                h.setdefault("protegidos", []).append(ant.isoformat())
                datos["escudos"] -= 1
                return "la semana pasada"
            return None
        previos, d = [], dia - timedelta(days=1)
        while len(previos) < 3 and d >= dia - timedelta(days=21):
            if _toca(h, d):
                previos.append(d)
            d -= timedelta(days=1)
        if len(previos) < 3:
            return None
        falla, antes1, antes2 = previos
        ok = lambda x: x.isoformat() in hechos or x.isoformat() in prot  # noqa: E731
        if not ok(falla) and ok(antes1) and ok(antes2):
            h.setdefault("protegidos", []).append(falla.isoformat())
            datos["escudos"] -= 1
            return DIAS_LARGOS[falla.weekday()]
        return None

    def marcar_habito(self, ref, hoy: date, dia: str | None = None, modo: str = "completo", deshacer: bool = False) -> dict:
        objetivo = hoy
        if dia not in (None, "", "hoy"):
            objetivo = hoy - timedelta(days=1) if _plano(dia) == "ayer" else date.fromisoformat(str(dia))
        if objetivo not in (hoy, hoy - timedelta(days=1)):
            raise ErrorJuego("Solo puedes marcar hábitos de hoy o de ayer.")
        modo = "minimo" if _plano(modo) in ("minimo", "min", "version minima") else "completo"

        def fn(datos):
            h = self.habito(datos, ref)
            f = objetivo.isoformat()
            refp = f"habito:{h['id']}:{f}"
            if deshacer:
                if f not in h["hechos"]:
                    raise ErrorJuego(f"«{h['nombre']}» no estaba marcado ese día.")
                del h["hechos"][f]
                quitado = self._revocar(datos, refp) or {"xp": 0, "monedas": 0}
                return {"mensaje": f"Desmarqué «{h['nombre']}».", **quitado, "logros": []}
            if h["frecuencia"]["tipo"] == "dias" and not _toca(h, objetivo):
                pass  # se permite hacerlo un día extra; cuenta igual
            anterior = h["hechos"].get(f)
            if anterior == modo:
                return {"mensaje": f"«{h['nombre']}» ya estaba marcado.", "xp": 0, "monedas": 0, "logros": []}
            if anterior:
                self._revocar(datos, refp)
            escudo = None if anterior else self._usar_escudo(datos, h, objetivo)
            h["hechos"][f] = modo
            racha = self._racha(h, hoy)
            datos["mejor_racha"] = max(datos["mejor_racha"], racha)
            xp, mon = self._premio_habito(h, racha, modo)
            res = self._premiar(datos, refp, xp, mon, h["categoria"], f"Hábito: {h['nombre']}" + (" (mínimo)" if modo == "minimo" else ""),
                                objetivo, "habitos") or {"xp": 0, "monedas": 0, "logros": []}
            res["racha"] = racha
            res["mensaje"] = f"«{h['nombre']}» hecho" + (" (versión mínima)" if modo == "minimo" else "") + "."
            if h["frecuencia"]["tipo"] == "semana":
                lunes = _lunes(objetivo)
                n = sum(1 for i in range(7) if (lunes + timedelta(days=i)).isoformat() in h["hechos"])
                res["mensaje"] += f" Esta semana: {n}/{h['frecuencia']['veces']}. Racha: {racha} semana{'s' if racha != 1 else ''}."
            else:
                res["mensaje"] += f" Racha: {racha}."
            if escudo:
                res["escudo"] = escudo
                res["mensaje"] += f" Usé un escudo para salvar tu racha ({escudo})."
            return res
        return self._cambiar(fn)

    # ------------------------------------------------------------ misiones

    def sugeridas(self, hoy: date) -> list[dict]:
        idx = random.Random(f"mision-{hoy.isoformat()}").sample(range(len(MISIONES_BANCO)), 3)
        salida = []
        for k, i in enumerate(idx):
            cat, dif, titulo, desc = MISIONES_BANCO[i]
            salida.append({"id": f"sug-{hoy.isoformat()}-{k}", "titulo": titulo, "descripcion": desc, "categoria": cat,
                           "dificultad": dif, "sugerida": True, "xp": DIF_MISION[dif][0], "monedas": DIF_MISION[dif][1]})
        return salida

    def crear_mision(self, d: dict, hoy: date) -> dict:
        titulo = str(d.get("titulo") or "").strip()[:120]
        if not titulo:
            raise ErrorJuego("Escribe el título de la misión.")
        fecha = str(d.get("fecha") or "").strip()
        if fecha:
            date.fromisoformat(fecha)

        def fn(datos):
            if sum(1 for m in datos["misiones"] if not m.get("hecha")) >= 40:
                raise ErrorJuego("Tienes 40 misiones pendientes. Completa o borra alguna.")
            m = {"id": _id(), "titulo": titulo, "descripcion": str(d.get("descripcion") or "").strip()[:300],
                 "categoria": categoria(d.get("categoria")), "dificultad": dificultad(d.get("dificultad")),
                 "fecha": fecha, "hecha": None, "creada": hoy.isoformat()}
            datos["misiones"].append(m)
            return dict(m)
        return self._cambiar(fn)

    def completar_mision(self, ref, hoy: date) -> dict:
        def fn(datos):
            r = str(ref or "").strip()
            if r.startswith("sug-"):
                m = next((x for x in self.sugeridas(hoy) if x["id"] == r), None)
                if not m:
                    raise ErrorJuego("Esa misión sugerida ya no está disponible (era de otro día).")
                datos["sugeridas"][r] = hoy.isoformat()
                datos["sugeridas"] = {k: v for k, v in datos["sugeridas"].items() if v >= (hoy - timedelta(days=10)).isoformat()}
            else:
                m = next((x for x in datos["misiones"] if x["id"] == r or _plano(x["titulo"]) == _plano(r)), None)
                if not m:
                    raise ErrorJuego(f"No encontré la misión «{ref}».")
                if m.get("hecha"):
                    raise ErrorJuego("Esa misión ya estaba hecha.")
                m["hecha"] = hoy.isoformat()
            xp, mon = DIF_MISION[m["dificultad"]]
            res = self._premiar(datos, f"mision:{m['id']}", xp, mon, m["categoria"], f"Misión: {m['titulo']}", hoy, "mision") \
                or {"xp": 0, "monedas": 0, "logros": []}
            res["mensaje"] = f"Misión cumplida: «{m['titulo']}»."
            return res
        return self._cambiar(fn)

    def borrar_mision(self, ref) -> dict:
        def fn(datos):
            m = next((x for x in datos["misiones"] if x["id"] == str(ref) or _plano(x["titulo"]) == _plano(ref)), None)
            if not m:
                raise ErrorJuego(f"No encontré la misión «{ref}».")
            datos["misiones"].remove(m)
            return m
        return self._cambiar(fn)

    # ------------------------------------------------------------ actividad real de Orga

    def actividad(self, tipo: str, ref: str, hoy: date, titulo: str = "", minutos: int = 0) -> dict | None:
        """Premia algo hecho en el resto de Orga. Cada cosa se premia una sola vez (ref)."""
        def fn(datos):
            t = (titulo or "").strip()[:80]
            if tipo == "tarea":
                return self._premiar(datos, f"tarea:{ref}", 12, 6, "disciplina", f"Tarea: {t}" if t else "Tarea completada", hoy, "tarea")
            if tipo == "estudio":
                m = max(0, int(minutos or 0))
                xp = max(5, min(40, m // 3))
                return self._premiar(datos, f"estudio:{ref}", xp, xp // 2, "aprendizaje", f"Estudio: {t}" if t else "Bloque de estudio",
                                     hoy, "minutos_estudio", m)
            if tipo == "evento":
                return self._premiar(datos, f"evento:{hoy.isoformat()}:{ref}", 8, 4, "disciplina", f"Agenda: {t}" if t else "Evento cumplido", hoy, "evento")
            if tipo == "enfoque":
                hechos = sum(1 for k, p in datos["premios"].items() if k.startswith("enfoque:") and p["fecha"] == hoy.isoformat())
                if hechos >= MAX_ENFOQUE_DIA:
                    return None
                return self._premiar(datos, f"enfoque:{ref}", 15, 8, "disciplina", "Bloque de enfoque terminado", hoy, "enfoque")
            raise ErrorJuego("Tipo de actividad desconocido.")
        try:
            return self._cambiar(fn)
        except Exception:  # noqa: BLE001 — un fallo del juego nunca debe romper la acción principal
            import traceback
            traceback.print_exc()
            return None

    # ------------------------------------------------------------ aprende hoy

    def leer_pildora(self, hoy: date) -> dict:
        def fn(datos):
            datos["aprende"].setdefault(hoy.isoformat(), {})["pildora"] = True
            return self._premiar(datos, f"pildora:{hoy.isoformat()}", 5, 3, "aprendizaje", "Píldora del día", hoy, "pildora") \
                or {"xp": 0, "monedas": 0, "logros": [], "mensaje": "Ya la habías leído hoy."}
        return self._cambiar(fn)

    def responder_quiz(self, hoy: date, respuestas: list) -> dict:
        def fn(datos):
            dia = datos["aprende"].setdefault(hoy.isoformat(), {})
            if dia.get("quiz"):
                raise ErrorJuego("Ya respondiste el cuestionario de hoy. Vuelve mañana.")
            resultado = aprende.corregir(hoy, respuestas)
            buenas = sum(1 for r in resultado if r["ok"])
            dia["quiz"] = {"buenas": buenas, "resultado": resultado}
            datos["aprende"] = {k: v for k, v in datos["aprende"].items() if k >= (hoy - timedelta(days=30)).isoformat()}
            if buenas == len(resultado):
                self._sumar(datos, "quiz_perfecto")
            xp = buenas * 4 + (10 if buenas == len(resultado) else 0)
            res = (self._premiar(datos, f"quiz:{hoy.isoformat()}", xp, buenas * 2, "aprendizaje", f"Cuestionario: {buenas}/5", hoy, "quiz")
                   if xp else None) or {"xp": 0, "monedas": 0, "logros": self._revisar_logros(datos, hoy)}
            res.update(buenas=buenas, resultado=resultado)
            return res
        return self._cambiar(fn)

    # ------------------------------------------------------------ tienda

    def comprar(self, item: str, hoy: date) -> dict:
        def fn(datos):
            if item in TIENDA:
                t = TIENDA[item]
                tengo = datos["escudos"] if item == "escudo" else datos["decor"].get(item, 0)
                if tengo >= t["max"]:
                    raise ErrorJuego(f"Ya tienes el máximo de «{t['nombre']}» ({t['max']}).")
                nombre, costo = t["nombre"], t["costo"]
            else:
                r = next((x for x in datos["recompensas"] if x["id"] == item or _plano(x["nombre"]) == _plano(item)), None)
                if not r:
                    raise ErrorJuego("Ese artículo no existe.")
                nombre, costo = r["nombre"], r["costo"]
            if datos["monedas"] < costo:
                raise ErrorJuego(f"Te faltan {costo - datos['monedas']} monedas para «{nombre}».")
            datos["monedas"] -= costo
            self._sumar(datos, "monedas_gastadas", costo)
            if item == "escudo":
                datos["escudos"] += 1
            elif item in TIENDA:
                datos["decor"][item] = datos["decor"].get(item, 0) + 1
            else:
                datos["canjes"].append({"nombre": nombre, "costo": costo, "fecha": hoy.isoformat()})
                datos["canjes"] = datos["canjes"][-50:]
            return {"mensaje": f"Compraste «{nombre}» por {costo} monedas.", "monedas": -costo, "xp": 0, "logros": []}
        return self._cambiar(fn)

    def guardar_recompensa(self, nombre: str, costo) -> dict:
        nombre = str(nombre or "").strip()[:60]
        if not nombre:
            raise ErrorJuego("Escribe el nombre de la recompensa (por ejemplo «Ver un capítulo»).")
        try:
            costo = int(costo)
        except (TypeError, ValueError):
            raise ErrorJuego("El costo debe ser un número de monedas.") from None
        if not 5 <= costo <= 5000:
            raise ErrorJuego("El costo va de 5 a 5000 monedas.")

        def fn(datos):
            r = next((x for x in datos["recompensas"] if _plano(x["nombre"]) == _plano(nombre)), None)
            if r:
                r["costo"] = costo
            else:
                if len(datos["recompensas"]) >= 20:
                    raise ErrorJuego("Tienes 20 recompensas. Borra alguna.")
                r = {"id": _id(), "nombre": nombre, "costo": costo}
                datos["recompensas"].append(r)
            return dict(r)
        return self._cambiar(fn)

    def borrar_recompensa(self, ref) -> dict:
        def fn(datos):
            r = next((x for x in datos["recompensas"] if x["id"] == str(ref) or _plano(x["nombre"]) == _plano(ref)), None)
            if not r:
                raise ErrorJuego("No encontré esa recompensa.")
            datos["recompensas"].remove(r)
            return r
        return self._cambiar(fn)

    # ------------------------------------------------------------ vista completa

    def _vista_habito(self, datos: dict, h: dict, hoy: date) -> dict:
        f_hoy, f_ayer = hoy.isoformat(), (hoy - timedelta(days=1)).isoformat()
        racha = self._racha(h, hoy)
        salvable = self._racha(h, hoy, escudo_pendiente=True) if datos["escudos"] > 0 else racha
        creado = h.get("creado", f_hoy)
        semana = []
        for i in range(6, -1, -1):
            d = hoy - timedelta(days=i)
            f = d.isoformat()
            estado = h["hechos"].get(f) or ("protegido" if f in h.get("protegidos", []) else
                                            "hoy" if d == hoy else "antes" if f < creado else
                                            "fallo" if _toca(h, d) and h["frecuencia"]["tipo"] != "semana" else "libre")
            semana.append({"fecha": f, "dia": DIAS[d.weekday()], "estado": estado})
        xp, mon = self._premio_habito(h, racha, "completo")
        v = {**{k: h[k] for k in ("id", "nombre", "categoria", "dificultad", "frecuencia", "cuando", "minimo", "archivado", "creado")},
             "frecuencia_txt": texto_frecuencia(h["frecuencia"]), "toca_hoy": _toca(h, hoy), "hecho_hoy": h["hechos"].get(f_hoy),
             "hecho_ayer": h["hechos"].get(f_ayer), "racha": racha, "racha_salvable": salvable if salvable > racha else 0,
             "fuerza": self._fuerza(h, hoy), "semana": semana, "xp": xp, "monedas": mon, "total": len(h["hechos"])}
        if h["frecuencia"]["tipo"] == "semana":
            lunes = _lunes(hoy)
            v["semana_hechos"] = sum(1 for i in range(7) if (lunes + timedelta(days=i)).isoformat() in h["hechos"])
            v["toca_hoy"] = v["semana_hechos"] < h["frecuencia"]["veces"] or bool(v["hecho_hoy"])
        return v

    def _mascota(self, datos: dict, vh: list[dict], hoy: date, hora: int) -> str:
        pendientes = [h for h in vh if h["toca_hoy"] and not h["hecho_hoy"] and not h["archivado"]]
        hechos = [h for h in vh if h["hecho_hoy"]]
        r = random.Random(f"ori-{hoy.isoformat()}-{len(hechos)}-{hora // 3}")
        if not datos["habitos"]:
            return "¡Hola! Soy Ori. Crea tu primer hábito y empezamos a construir tu ciudad juntos."
        enriesgo = [h for h in pendientes if h["racha"] >= 3 or h["racha_salvable"]]
        if enriesgo and hora >= 18:
            h = max(enriesgo, key=lambda x: max(x["racha"], x["racha_salvable"]))
            return f"Tu racha de «{h['nombre']}» ({max(h['racha'], h['racha_salvable'])}) te espera. Si hoy cuesta, haz la versión mínima: cuenta igual."
        if not pendientes and hechos:
            return r.choice(["¡Día completo! La ciudad lo nota: hoy brilla más.", "Todo listo por hoy. Descansar también es parte del plan.",
                             "Así se hace. Nada mal para un " + DIAS_LARGOS[hoy.weekday()] + "… o el día que sea."])
        if hechos:
            ultimo = hechos[-1]
            edif = CATEGORIAS[ultimo["categoria"]]["edificio"].lower()
            return r.choice([f"Así se hace. El {edif} premia la constancia." if ultimo["categoria"] != "bienestar" else "Así se hace. El jardín crece con cada día.",
                             f"Llevas {len(hechos)} de {len(hechos) + len(pendientes)} hoy. ¡Sigue así!",
                             "Cada pequeña cosa suma. Mira cómo crece tu ciudad."])
        facil = min(pendientes, key=lambda x: list(DIFICULTAD).index(x["dificultad"])) if pendientes else None
        if facil:
            return r.choice([f"¿Empezamos con algo fácil? «{facil['nombre']}» y ya tienes el primer paso.",
                             f"Un hábito a la vez. Hoy toca «{facil['nombre']}»" + (f" ({facil['cuando'].lower()})." if facil["cuando"] else "."),
                             "Hoy aún no marcas nada. Dos minutos bastan para empezar."])
        return "Hoy no te toca ningún hábito. Mira las misiones del día si quieres sumar más."

    def estado(self, ahora: datetime) -> dict:
        hoy = ahora.date()
        datos = self.cargar()
        nivel, dentro, pide = nivel_de(datos["xp"])
        vh = [self._vista_habito(datos, h, hoy) for h in datos["habitos"]]
        dias_activos, d = 0, hoy if datos["dias"].get(hoy.isoformat()) else hoy - timedelta(days=1)
        while datos["dias"].get(d.isoformat()) and dias_activos < 1000:
            dias_activos += 1
            d -= timedelta(days=1)
        sug = self.sugeridas(hoy)
        for m in sug:
            m["hecha"] = datos["sugeridas"].get(m["id"])
        propias = sorted(datos["misiones"], key=lambda m: (bool(m.get("hecha")), m.get("fecha") or "9999", m["creada"]))
        propias = [m for m in propias if not m.get("hecha") or m["hecha"] >= (hoy - timedelta(days=7)).isoformat()]
        for m in propias:
            m["xp"], m["monedas"] = DIF_MISION[m["dificultad"]]
        edificios = []
        for k, c in CATEGORIAS.items():
            xp = datos["xp_cat"][k]
            n = nivel_edificio(xp)
            edificios.append({"cat": k, **c, "nivel": n, "xp": xp, "desde": ([0] + UMBRAL_EDIFICIO)[n],
                              "hasta": UMBRAL_EDIFICIO[n] if n < len(UMBRAL_EDIFICIO) else None})
        st = self._stats(datos)
        logros = [{"id": lid, "nombre": nombre, "desc": desc, "icono": icono, "monedas": monedas, "meta": meta,
                   "avance": min(meta, st.get(clave, 0)), "fecha": datos["logros"].get(lid)}
                  for lid, nombre, desc, icono, clave, meta, monedas in LOGROS]
        dia_aprende = datos["aprende"].get(hoy.isoformat(), {})
        preguntas = [{k: v for k, v in p.items() if k != "_i"} for p in aprende.cuestionario(hoy)]
        actividad = {(hoy - timedelta(days=i)).isoformat(): datos["dias"].get((hoy - timedelta(days=i)).isoformat(), 0) for i in range(83, -1, -1)}
        tienda = [{"id": k, **t, "tengo": datos["escudos"] if k == "escudo" else datos["decor"].get(k, 0)} for k, t in TIENDA.items()]
        return {
            "hoy": hoy.isoformat(), "hora": ahora.hour, "nivel": nivel, "xp": datos["xp"], "xp_nivel": dentro, "xp_pide": pide,
            "monedas": datos["monedas"], "escudos": datos["escudos"], "dias_activos": dias_activos, "mejor_racha": datos["mejor_racha"],
            "xp_hoy": datos["dias"].get(hoy.isoformat(), 0),
            "habitos": vh, "misiones": {"sugeridas": sug, "propias": propias}, "edificios": edificios, "decor": datos["decor"],
            "logros": logros, "tienda": tienda, "recompensas": datos["recompensas"], "canjes": datos["canjes"][-10:][::-1],
            "aprende": {"pildora": aprende.pildora(hoy), "pildora_leida": bool(dia_aprende.get("pildora")),
                        "preguntas": preguntas, "quiz": dia_aprende.get("quiz")},
            "actividad": actividad, "historial": datos["historial"][-15:][::-1],
            "mascota": self._mascota(datos, vh, hoy, ahora.hour),
            "categorias": CATEGORIAS, "dificultades": {k: {"nombre": NOMBRE_DIF[k], "xp": v[0], "monedas": v[1]} for k, v in DIFICULTAD.items()},
            "contadores": st,
        }

    def texto(self, ahora: datetime) -> str:
        """Resumen para Claude y para el agente de Orga."""
        e = self.estado(ahora)
        lineas = [f"MI CIUDAD (hábitos y juego): nivel {e['nivel']} ({e['xp_nivel']}/{e['xp_pide']} XP), {e['monedas']} monedas, "
                  f"{e['escudos']} escudos de racha, {e['dias_activos']} días activos seguidos, {e['xp_hoy']} XP hoy."]
        activos = [h for h in e["habitos"] if not h["archivado"]]
        if activos:
            lineas.append("Hábitos (id · nombre · categoría · dificultad · frecuencia · estado hoy · racha · fuerza):")
            for h in activos:
                hoy_txt = ("hecho" + (" (mínimo)" if h["hecho_hoy"] == "minimo" else "")) if h["hecho_hoy"] else ("pendiente" if h["toca_hoy"] else "no toca hoy")
                extra = f" · semana {h['semana_hechos']}/{h['frecuencia']['veces']}" if h["frecuencia"]["tipo"] == "semana" else ""
                cuando = f" · cuándo: {h['cuando']}" if h["cuando"] else ""
                minimo = f" · mínimo: {h['minimo']}" if h["minimo"] else ""
                lineas.append(f"- {h['id']} · {h['nombre']} · {CATEGORIAS[h['categoria']]['corto']} · {NOMBRE_DIF[h['dificultad']]} · "
                              f"{h['frecuencia_txt']} · {hoy_txt} · racha {h['racha']}{extra} · fuerza {h['fuerza']}%{cuando}{minimo}")
        else:
            lineas.append("Aún no hay hábitos creados.")
        arch = [h["nombre"] for h in e["habitos"] if h["archivado"]]
        if arch:
            lineas.append("Archivados: " + ", ".join(arch))
        pend = [m for m in e["misiones"]["propias"] if not m.get("hecha")]
        lineas.append("Misiones sugeridas de hoy: " + "; ".join(f"{m['id']} «{m['titulo']}»" + (" (hecha)" if m["hecha"] else "") for m in e["misiones"]["sugeridas"]))
        if pend:
            lineas.append("Misiones propias pendientes: " + "; ".join(f"{m['id']} «{m['titulo']}»" + (f" para {m['fecha']}" if m["fecha"] else "") for m in pend))
        lineas.append("Ciudad: " + ", ".join(f"{b['edificio']} nivel {b['nivel']}" for b in e["edificios"]))
        if e["recompensas"]:
            lineas.append("Recompensas de la tienda: " + ", ".join(f"{r['nombre']} ({r['costo']} monedas)" for r in e["recompensas"]))
        return "\n".join(lineas)
