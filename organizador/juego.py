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
import re
import random
import threading
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path

from . import aprende
from .ciudad_contenido import ADVIENTO_ESPECIAL, ADVIENTO_MENSAJES, HITOS, IDEAS, TEMAS, nivel_ayuntamiento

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
    "palmera": {"nombre": "Palmera", "costo": 30, "max": 6, "icono": "🌴", "desc": "Un toque de playa."},
    "arbusto": {"nombre": "Arbusto", "costo": 10, "max": 10, "icono": "🌿", "desc": "Verde para cualquier rincón."},
    "kiosko": {"nombre": "Kiosko", "costo": 80, "max": 2, "icono": "🏪", "desc": "Una tiendita para tu barrio."},
}
# Objetos que se pueden mover en el editor (los del adviento también)
MOVIBLES = ("arbol", "flores", "farol", "banca", "fuente", "estatua", "palmera", "arbusto", "kiosko", "pino", "chocolatada", "nacimiento")
ARBOLES_GRATIS = 2
# Suelos para personalizar la ciudad: se desbloquean una vez con monedas
SUELOS = {
    "pasto": {"nombre": "Pasto", "costo": 0, "icono": "🌱"},
    "primavera": {"nombre": "Primavera", "costo": 60, "icono": "🌸"},
    "arena": {"nombre": "Playa", "costo": 80, "icono": "🏖️"},
    "otono": {"nombre": "Otoño", "costo": 80, "icono": "🍂"},
    "nieve": {"nombre": "Nieve", "costo": 100, "icono": "❄️"},
    "magia": {"nombre": "Mágico", "costo": 150, "icono": "🔮"},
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
    ("semana_tema", "Semana completa", "Haz las 5 misiones de una semana temática.", "📘", "temas", 1, 40),
    ("cuatro_temas", "Cuatro capítulos", "Completa 4 semanas temáticas.", "📚", "temas", 4, 120),
    ("alcalde", "Alcalde", "Lleva el Ayuntamiento a nivel 5.", "🏛️", "ayuntamiento", 5, 100),
    ("diario_7", "Diario de a bordo", "Escribe 7 veces en tu diario del día.", "📓", "reflexion", 7, 40),
    ("de_vuelta", "De vuelta", "Vuelve después de 3 días o más y suma algo.", "👋", "regreso", 1, 20),
    ("adviento", "Adviento completo", "Abre las 24 ventanas del calendario de adviento.", "🎄", "adviento", 24, 150),
    ("rutina_1", "Día redondo", "Cumple todos los bloques de una rutina.", "🗓️", "rutina", 1, 30),
    ("rutina_10", "Rutina de acero", "Cumple 10 rutinas completas.", "⚙️", "rutina", 10, 120),
    ("evitar_7", "Una semana sin caer", "Racha de 7 en un hábito para dejar algo.", "🚭", "mejor_negativo", 7, 50),
]
# Ori evoluciona con tu nivel: (nivel desde, etapa, descripción)
ETAPAS = [(1, "Semilla", "Recién llegado a la ciudad."), (5, "Explorador", "Ya conoce cada calle."),
          (10, "Guardián", "Cuida la ciudad con su escudo."), (20, "Leyenda", "Toda la ciudad lo saluda.")]
MAX_DESCANSOS_SEMANA = 2
ANIMOS = {1: "😞", 2: "😕", 3: "😐", 4: "🙂", 5: "😄"}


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


def _toca(h: dict, d: date, desc=()) -> bool:
    """¿Le toca ese día? Los días de descanso avisados no cuentan (salvo que igual lo hayas hecho)."""
    if desc and d.isoformat() in desc and d.isoformat() not in h["hechos"]:
        return False
    f = h["frecuencia"]
    return f["tipo"] != "dias" or d.weekday() in f["dias"]


def _necesita(h: dict, lunes: date, desc=()) -> int:
    """Veces que pide un hábito semanal esa semana: se descuentan los días de descanso avisados."""
    dd = sum(1 for i in range(7) if (lunes + timedelta(days=i)).isoformat() in desc) if desc else 0
    return h["frecuencia"]["veces"] - dd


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
                     ("xp_cat", {}), ("aprende", {}), ("sugeridas", {}), ("descansos", []), ("tema_hechas", {}),
                     ("estatuas", []), ("hitos", {}), ("reflexiones", {}), ("adviento", {}), ("ajustes", {})):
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
        f0 = dia.isoformat()
        regreso = 0
        if not datos["dias"].get(f0):
            previos = [k for k, v in datos["dias"].items() if v > 0 and k < f0]
            if previos:
                ausente = (dia - date.fromisoformat(max(previos))).days - 1
                if ausente >= 3:
                    regreso = ausente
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
        if regreso:
            datos["monedas"] += 20
            self._sumar(datos, "monedas_ganadas", 20)
            self._sumar(datos, "regreso")
            res["monedas"] += 20
            res["bienvenida"] = regreso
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
        c["ayuntamiento"] = nivel_ayuntamiento(c["nivel"])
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
            if d.get("tipo") not in (None, ""):
                t = _plano(d["tipo"])
                h["tipo"] = "negativo" if t in ("negativo", "dejar", "evitar", "malo") else "positivo"
            if "meta" in d and d["meta"] is not None:
                try:
                    meta = int(float(d["meta"] or 0))
                except (TypeError, ValueError):
                    raise ErrorJuego("La meta diaria debe ser un número (por ejemplo 20).") from None
                if meta < 0 or meta > 100000:
                    raise ErrorJuego("La meta diaria va de 1 a 100000.")
                h["meta"] = meta if meta > 1 else 0
                if not h["meta"]:
                    h.pop("unidad", None)
            if d.get("unidad") is not None and h.get("meta"):
                h["unidad"] = str(d["unidad"]).strip()[:20]
            if h.get("tipo") == "negativo":
                h["meta"] = 0
            return dict(h), nueva
        return self._cambiar(fn)

    def borrar_habito(self, ref) -> dict:
        def fn(datos):
            h = self.habito(datos, ref)
            datos["habitos"].remove(h)
            return h
        return self._cambiar(fn)

    def _racha(self, h: dict, hoy: date, escudo_pendiente: bool = False, desc=()) -> int:
        hechos, prot = h["hechos"], set(h.get("protegidos", []))
        creado = date.fromisoformat(h.get("creado", hoy.isoformat()))
        if h["frecuencia"]["tipo"] == "semana":
            lunes = _lunes(hoy)
            cuenta = lambda l: sum(1 for i in range(7) if (l + timedelta(days=i)).isoformat() in hechos)  # noqa: E731
            pide = lambda l: _necesita(h, l, desc)  # noqa: E731
            racha = 1 if pide(lunes) > 0 and cuenta(lunes) >= pide(lunes) else 0
            l, salvado = lunes - timedelta(days=7), False
            while l >= _lunes(creado) - timedelta(days=7) and racha < 400:
                if pide(l) <= 0:
                    pass  # semana de descanso avisado: ni suma ni rompe
                elif cuenta(l) >= pide(l):
                    racha += 1
                elif l.isoformat() in prot or (escudo_pendiente and not salvado and l == lunes - timedelta(days=7)):
                    salvado = True
                else:
                    break
                l -= timedelta(days=7)
            return racha
        racha, d, salvado = 0, hoy, False
        if _toca(h, hoy, desc) and hoy.isoformat() not in hechos:
            d = hoy - timedelta(days=1)
        primer_fallo = True
        while d >= creado - timedelta(days=1) and racha < 1000:
            if _toca(h, d, desc):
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

    def _fuerza(self, h: dict, hoy: date, desc=()) -> int:
        """0-100. Sube con cada día cumplido y baja de a poco al fallar (no se va a cero por un día)."""
        hechos, prot = h["hechos"], set(h.get("protegidos", []))
        creado = date.fromisoformat(h.get("creado", hoy.isoformat()))
        inicio = max(creado, hoy - timedelta(days=120))
        s = 0.0
        if h["frecuencia"]["tipo"] == "semana":
            l = _lunes(inicio)
            while l <= _lunes(hoy):
                n = sum(1 for i in range(7) if (l + timedelta(days=i)).isoformat() in hechos)
                veces = _necesita(h, l, desc)
                if veces <= 0:
                    l += timedelta(days=7)
                    continue
                if l < _lunes(hoy) or n >= veces:
                    v = 1.0 if l.isoformat() in prot else min(1.0, n / veces)
                    s = s * 0.75 + 0.25 * v
                l += timedelta(days=7)
            return round(s * 100)
        d = inicio
        while d <= hoy:
            if _toca(h, d, desc):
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
        desc = set(datos["descansos"])
        if h["frecuencia"]["tipo"] == "semana":
            ant = _lunes(dia) - timedelta(days=7)
            cuenta = lambda l: sum(1 for i in range(7) if (l + timedelta(days=i)).isoformat() in hechos)  # noqa: E731
            pide = lambda l: _necesita(h, l, desc)  # noqa: E731
            if pide(ant) > 0 and cuenta(ant) < pide(ant) and ant.isoformat() not in prot and cuenta(ant - timedelta(days=7)) >= pide(ant - timedelta(days=7)):
                h.setdefault("protegidos", []).append(ant.isoformat())
                datos["escudos"] -= 1
                return "la semana pasada"
            return None
        previos, d = [], dia - timedelta(days=1)
        while len(previos) < 3 and d >= dia - timedelta(days=21):
            if _toca(h, d, desc):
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
            if f in h.get("recaidas", {}):
                raise ErrorJuego(f"Ese día marcaste que caíste en «{h['nombre']}». Si fue un error, quita la recaída primero.")
            anterior = h["hechos"].get(f)
            if anterior == modo:
                return {"mensaje": f"«{h['nombre']}» ya estaba marcado.", "xp": 0, "monedas": 0, "logros": []}
            if anterior:
                self._revocar(datos, refp)
            escudo = None if anterior else self._usar_escudo(datos, h, objetivo)
            h["hechos"][f] = modo
            racha = self._racha(h, hoy, desc=set(datos["descansos"]))
            datos["mejor_racha"] = max(datos["mejor_racha"], racha)
            if h.get("tipo") == "negativo":
                datos["contadores"]["mejor_negativo"] = max(datos["contadores"].get("mejor_negativo", 0), racha)
            xp, mon = self._premio_habito(h, racha, modo)
            res = self._premiar(datos, refp, xp, mon, h["categoria"], f"Hábito: {h['nombre']}" + (" (mínimo)" if modo == "minimo" else ""),
                                objetivo, "habitos") or {"xp": 0, "monedas": 0, "logros": []}
            res["racha"] = racha
            res["mensaje"] = (f"Hoy evitaste «{h['nombre']}». ¡Bien!" if h.get("tipo") == "negativo" else
                              f"«{h['nombre']}» hecho" + (" (versión mínima)" if modo == "minimo" else "") + ".")
            if h["frecuencia"]["tipo"] == "semana":
                lunes = _lunes(objetivo)
                n = sum(1 for i in range(7) if (lunes + timedelta(days=i)).isoformat() in h["hechos"])
                res["mensaje"] += f" Esta semana: {n}/{h['frecuencia']['veces']}. Racha: {racha} semana{'s' if racha != 1 else ''}."
            else:
                res["mensaje"] += f" Racha: {racha}."
            if escudo:
                res["escudo"] = escudo
                res["mensaje"] += f" Usé un escudo para salvar tu racha ({escudo})."
            if h["frecuencia"]["tipo"] != "semana":
                for dias_h, titulo, msg, mon_h, estatua in HITOS:
                    clave = f"{h['id']}:{dias_h}"
                    if racha >= dias_h and clave not in datos["hitos"]:
                        datos["hitos"][clave] = f
                        datos["monedas"] += mon_h
                        self._sumar(datos, "monedas_ganadas", mon_h)
                        res["monedas"] = res.get("monedas", 0) + mon_h
                        res["hito"] = {"dias": dias_h, "titulo": titulo, "mensaje": msg, "monedas": mon_h, "habito": h["nombre"]}
                        if estatua:
                            self._dar_estatua(datos, f"hito-{h['id']}-{dias_h}", estatua, "🏆", f"Racha de {dias_h} en «{h['nombre']}»", objetivo)
                            res["estatua"] = estatua
                if res.get("hito"):
                    res["mensaje"] += f" ¡Hito «{res['hito']['titulo']}» (+{res['hito']['monedas']} monedas)!"
            if res.get("bienvenida"):
                res["mensaje"] += f" ¡Qué bueno verte de vuelta tras {res['bienvenida']} días! +20 monedas."
            return res
        return self._cambiar(fn)

    def registrar_cantidad(self, ref, hoy: date, cantidad, sumar: bool = True, dia: str | None = None) -> dict:
        """Hábitos con meta (ej. 20 páginas): suma (o fija) lo hecho; al llegar a la meta se marca solo."""
        objetivo = hoy - timedelta(days=1) if _plano(dia) == "ayer" else hoy
        try:
            n = float(cantidad)
        except (TypeError, ValueError):
            raise ErrorJuego("La cantidad debe ser un número.") from None

        def fn(datos):
            h = self.habito(datos, ref)
            if not h.get("meta"):
                raise ErrorJuego(f"«{h['nombre']}» no tiene meta de cantidad. Márcalo como hecho, o ponle una meta al editarlo.")
            f = objetivo.isoformat()
            cant = h.setdefault("cantidades", {})
            nuevo = max(0, min(h["meta"] * 10, (cant.get(f, 0) if sumar else 0) + n))
            nuevo = int(nuevo) if float(nuevo).is_integer() else round(nuevo, 1)
            cant[f] = nuevo
            for k in sorted(cant)[:-60]:
                del cant[k]
            return h["id"], nuevo, h["meta"], h.get("unidad", ""), h["hechos"].get(f), h["nombre"]
        hid, nuevo, meta, unidad, marcado, nombre = self._cambiar(fn)
        res = {"xp": 0, "monedas": 0, "logros": [], "cantidad": nuevo, "meta": meta}
        if nuevo >= meta and marcado != "completo":
            res = {**self.marcar_habito(hid, hoy, objetivo.isoformat(), "completo"), "cantidad": nuevo, "meta": meta}
            res["mensaje"] = f"¡Meta cumplida en «{nombre}»: {nuevo}/{meta} {unidad}!".replace("  ", " ") + " " + res["mensaje"].split(". ", 1)[-1]
        elif nuevo < meta and marcado:
            self.marcar_habito(hid, hoy, objetivo.isoformat(), deshacer=True)
            res["mensaje"] = f"«{nombre}»: {nuevo}/{meta} {unidad}. Aún no llegas a la meta."
            res["desmarcado"] = True
        else:
            res["mensaje"] = f"«{nombre}»: {nuevo}/{meta} {unidad}" + (". ¡Meta cumplida!" if nuevo >= meta else f". Te faltan {round(meta - nuevo, 1):g}.")
        return res

    def recaida(self, ref, hoy: date, deshacer: bool = False) -> dict:
        """Hábitos para dejar algo: anota que hoy caíste (corta la racha, sin quitar XP de otros días)."""
        f = hoy.isoformat()

        def fn(datos):
            h = self.habito(datos, ref)
            if h.get("tipo") != "negativo":
                raise ErrorJuego(f"«{h['nombre']}» no es un hábito para dejar algo.")
            rec = h.setdefault("recaidas", {})
            if deshacer:
                rec.pop(f, None)
                return {"mensaje": f"Quité la recaída de hoy en «{h['nombre']}».", "xp": 0, "monedas": 0, "logros": []}
            rec[f] = True
            quitado = {"xp": 0, "monedas": 0}
            if f in h["hechos"]:
                del h["hechos"][f]
                quitado = self._revocar(datos, f"habito:{h['id']}:{f}") or quitado
            return {"mensaje": f"Anotado. Caer un día no borra tu progreso: mañana empiezas de nuevo con «{h['nombre']}».",
                    **quitado, "logros": []}
        return self._cambiar(fn)

    def habitos_para(self, dia: date, hoy: date) -> list[dict]:
        """Hábitos que tocan ese día y aún no están hechos (para armar la rutina)."""
        datos = self.cargar()
        desc = set(datos["descansos"])
        f = dia.isoformat()
        res = []
        for h in datos["habitos"]:
            if h.get("archivado") or f in h["hechos"] or f in h.get("recaidas", {}) or f in desc:
                continue
            if h["frecuencia"]["tipo"] == "semana":
                lunes = _lunes(dia)
                n = sum(1 for i in range(7) if (lunes + timedelta(days=i)).isoformat() in h["hechos"])
                if n >= _necesita(h, lunes, desc):
                    continue
            elif not _toca(h, dia, desc):
                continue
            if h.get("tipo") == "negativo":
                continue  # para dejar algo: no ocupa un bloque de tiempo
            nombre = h["nombre"] + (f" ({h['meta']} {h.get('unidad', '')})".replace(" )", ")") if h.get("meta") else "")
            res.append({"id": h["id"], "nombre": nombre, "cuando": h.get("cuando", ""), "dificultad": h["dificultad"],
                        "categoria": h["categoria"]})
        return res

    def premio_rutina(self, hoy: date, fecha: str) -> dict | None:
        def fn(datos):
            return self._premiar(datos, f"rutina:{fecha}", 40, 25, "disciplina", f"Rutina del {fecha} cumplida", hoy, "rutina")
        return self._cambiar(fn)

    def _efectividad(self, datos: dict, hoy: date, dias: int) -> dict:
        """% de cumplimiento de hábitos por categoría en los últimos días (hoy solo cuenta si ya lo hiciste)."""
        desc = set(datos["descansos"])
        suma = {c: [0.0, 0.0] for c in CATEGORIAS}
        desde = hoy - timedelta(days=dias - 1)
        for h in datos["habitos"]:
            if h.get("archivado"):
                continue
            creado = date.fromisoformat(h.get("creado", hoy.isoformat()))
            ini = max(desde, creado)
            if h["frecuencia"]["tipo"] == "semana":
                l = _lunes(ini)
                while l <= hoy:
                    pide = _necesita(h, l, desc)
                    n = sum(1 for i in range(7) if (l + timedelta(days=i)).isoformat() in h["hechos"])
                    if pide > 0 and (l + timedelta(days=6) < hoy or n >= pide):
                        suma[h["categoria"]][0] += min(1.0, n / pide)
                        suma[h["categoria"]][1] += 1
                    l += timedelta(days=7)
                continue
            d = ini
            while d <= hoy:
                f = d.isoformat()
                if _toca(h, d, desc) and (d < hoy or f in h["hechos"]):
                    suma[h["categoria"]][0] += {"completo": 1.0, "minimo": 0.6}.get(h["hechos"].get(f), 0.0)
                    suma[h["categoria"]][1] += 1
                d += timedelta(days=1)
        return {c: (round(100 * a / b) if b else None) for c, (a, b) in suma.items()}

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

    @staticmethod
    def tema(hoy: date) -> tuple:
        a, sem, _ = hoy.isocalendar()
        return TEMAS[(a * 53 + sem) % len(TEMAS)], f"{a}-{sem:02d}"

    def misiones_tema(self, hoy: date) -> list[dict]:
        t, clave = self.tema(hoy)
        return [{"id": f"tema-{clave}-{k}", "titulo": titulo, "descripcion": desc, "categoria": cat, "dificultad": dif, "tema": True,
                 "xp": DIF_MISION[dif][0], "monedas": DIF_MISION[dif][1]} for k, (cat, dif, titulo, desc) in enumerate(t[7])]

    @staticmethod
    def _dar_estatua(datos: dict, eid: str, nombre: str, icono: str, motivo: str, dia: date) -> None:
        if not any(e["id"] == eid for e in datos["estatuas"]):
            datos["estatuas"].append({"id": eid, "nombre": nombre, "icono": icono, "motivo": motivo, "fecha": dia.isoformat()})

    def completar_mision(self, ref, hoy: date) -> dict:
        def fn(datos):
            r = str(ref or "").strip()
            if r.startswith("tema-"):
                lista = self.misiones_tema(hoy)
                m = next((x for x in lista if x["id"] == r), None)
                if not m:
                    raise ErrorJuego("Esa misión era de otra semana temática.")
                if r in datos["tema_hechas"]:
                    raise ErrorJuego("Esa misión ya estaba hecha.")
                datos["tema_hechas"][r] = hoy.isoformat()
                datos["tema_hechas"] = {k: v for k, v in datos["tema_hechas"].items() if v >= (hoy - timedelta(days=60)).isoformat()}
                xp, mon = DIF_MISION[m["dificultad"]]
                res = self._premiar(datos, f"mision:{r}", xp, mon, m["categoria"], f"Semana temática: {m['titulo']}", hoy, "mision") \
                    or {"xp": 0, "monedas": 0, "logros": []}
                res["mensaje"] = f"Misión de la semana cumplida: «{m['titulo']}»."
                hechas = sum(1 for x in lista if x["id"] in datos["tema_hechas"])
                t, clave = self.tema(hoy)
                if hechas == len(lista):
                    extra = self._premiar(datos, f"tema-completo:{clave}", 30, 60, t[3], f"{t[1]} completa", hoy, "temas") or {}
                    self._dar_estatua(datos, f"tema-{t[0]}-{clave}", t[6], t[2], t[1], hoy)
                    res["xp"] += extra.get("xp", 0)
                    res["monedas"] += extra.get("monedas", 0)
                    res["logros"] += extra.get("logros", [])
                    for k in ("nivel_nuevo", "edificio"):
                        if extra.get(k):
                            res[k] = extra[k]
                    res["estatua"] = t[6]
                    res["tema_completo"] = t[1]
                    res["mensaje"] += f" ¡Completaste la {t[1].lower()}! {t[5]} Ganaste la {t[6]} y 60 monedas."
                else:
                    res["mensaje"] += f" Llevas {hechas} de {len(lista)} esta semana."
                return res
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
            if item.startswith("suelo-") and item[6:] in SUELOS:
                clave = item[6:]
                tengo_s = datos["ajustes"].setdefault("suelos", ["pasto"])
                if clave in tengo_s:
                    raise ErrorJuego(f"Ya tienes el suelo «{SUELOS[clave]['nombre']}».")
                costo = SUELOS[clave]["costo"]
                if datos["monedas"] < costo:
                    raise ErrorJuego(f"Te faltan {costo - datos['monedas']} monedas para el suelo «{SUELOS[clave]['nombre']}».")
                datos["monedas"] -= costo
                self._sumar(datos, "monedas_gastadas", costo)
                tengo_s.append(clave)
                datos["ajustes"]["suelo"] = clave
                return {"mensaje": f"Desbloqueaste el suelo «{SUELOS[clave]['nombre']}» y ya lo puse en tu ciudad.", "monedas": -costo, "xp": 0, "logros": []}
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

    # ------------------------------------------------------------ descansos avisados

    @staticmethod
    def _fecha(valor, hoy: date) -> date:
        t = _plano(valor)
        if t in ("", "hoy"):
            return hoy
        if t in ("manana", "mañana"):
            return hoy + timedelta(days=1)
        if t == "pasado manana":
            return hoy + timedelta(days=2)
        try:
            return date.fromisoformat(str(valor).strip())
        except ValueError:
            raise ErrorJuego("La fecha debe ser «hoy», «mañana» o AAAA-MM-DD.") from None

    def avisar_descanso(self, fecha, hoy: date, quitar: bool = False) -> dict:
        """Avisa un día que no podrás cumplir: tus rachas no se rompen ese día. Máximo 2 por semana, desde hoy."""
        d = self._fecha(fecha, hoy)
        f = d.isoformat()

        def fn(datos):
            desc = datos["descansos"]
            if quitar:
                if f not in desc:
                    raise ErrorJuego("Ese día no estaba marcado como descanso.")
                if d < hoy:
                    raise ErrorJuego("No se puede quitar un descanso de un día que ya pasó.")
                desc.remove(f)
                return {"mensaje": f"Quité el descanso del {DIAS_LARGOS[d.weekday()]} {d.day}.", "xp": 0, "monedas": 0, "logros": []}
            if d < hoy:
                raise ErrorJuego("El descanso se avisa con anticipación: puede ser hoy o un día futuro, no uno que ya pasó.")
            if d > hoy + timedelta(days=60):
                raise ErrorJuego("Solo puedes avisar descansos hasta 60 días antes.")
            if f in desc:
                raise ErrorJuego("Ese día ya estaba marcado como descanso.")
            lunes = _lunes(d)
            en_semana = sum(1 for x in desc if _lunes(date.fromisoformat(x)) == lunes)
            if en_semana >= MAX_DESCANSOS_SEMANA:
                raise ErrorJuego(f"Ya tienes {MAX_DESCANSOS_SEMANA} días de descanso esa semana. Es el máximo.")
            desc.append(f)
            desc.sort()
            datos["descansos"] = [x for x in desc if x >= (hoy - timedelta(days=400)).isoformat()]
            return {"mensaje": f"Listo: el {DIAS_LARGOS[d.weekday()]} {d.day} es día de descanso. Tus rachas no se rompen ese día.",
                    "xp": 0, "monedas": 0, "logros": []}
        return self._cambiar(fn)

    # ------------------------------------------------------------ diario del día

    def guardar_reflexion(self, hoy: date, animo, texto: str = "") -> dict:
        try:
            animo = int(animo)
        except (TypeError, ValueError):
            raise ErrorJuego("El ánimo va de 1 (mal) a 5 (excelente).") from None
        if animo not in ANIMOS:
            raise ErrorJuego("El ánimo va de 1 (mal) a 5 (excelente).")
        texto = str(texto or "").strip()[:500]

        def fn(datos):
            f = hoy.isoformat()
            datos["reflexiones"][f] = {"animo": animo, "texto": texto}
            if len(datos["reflexiones"]) > 400:
                for k in sorted(datos["reflexiones"])[:-400]:
                    del datos["reflexiones"][k]
            res = self._premiar(datos, f"reflexion:{f}", 6, 3, "bienestar", "Diario del día", hoy, "reflexion") \
                or {"xp": 0, "monedas": 0, "logros": []}
            res["mensaje"] = "Guardé tu diario de hoy." if res.get("xp") else "Actualicé tu diario de hoy."
            return res
        return self._cambiar(fn)

    # ------------------------------------------------------------ calendario de adviento

    def abrir_adviento(self, hoy: date, dia=None) -> dict:
        if hoy.month != 12:
            raise ErrorJuego("El calendario de adviento solo está en diciembre (ventanas del 1 al 24).")
        try:
            n = int(dia) if dia not in (None, "", "hoy") else hoy.day
        except (TypeError, ValueError):
            raise ErrorJuego("La ventana es un número del 1 al 24.") from None
        if not 1 <= n <= 24:
            raise ErrorJuego("Las ventanas van del 1 al 24.")
        if n > hoy.day:
            raise ErrorJuego(f"La ventana {n} todavía no se puede abrir: espera al {n} de diciembre.")

        def fn(datos):
            anio = datos["adviento"].setdefault(str(hoy.year), {})
            if str(n) in anio:
                raise ErrorJuego(f"La ventana {n} ya estaba abierta.")
            anio[str(n)] = hoy.isoformat()
            res = self._premiar(datos, f"adviento:{hoy.year}-{n}", 5, 10, "bienestar", f"Adviento: ventana {n}", hoy, "adviento") \
                or {"xp": 0, "monedas": 0, "logros": []}
            res["mensaje"] = f"Ventana {n}: {ADVIENTO_MENSAJES[n - 1]}"
            if n in ADVIENTO_ESPECIAL:
                did, nombre, icono, desc = ADVIENTO_ESPECIAL[n]
                datos["decor"][did] = 1
                res["regalo"] = {"id": did, "nombre": nombre, "icono": icono, "desc": desc}
                res["mensaje"] += f" Regalo: {nombre} para tu ciudad."
                if n == 24:
                    self._dar_estatua(datos, f"adviento-{hoy.year}", nombre, icono, f"Adviento {hoy.year} completo" if len(anio) == 24 else f"Adviento {hoy.year}", hoy)
            return res
        return self._cambiar(fn)

    # ------------------------------------------------------------ ajustes

    def ajustes(self, d: dict) -> dict:
        def fn(datos):
            a = datos["ajustes"]
            if d.get("monedas_prueba") is not None:
                try:
                    n = int(d["monedas_prueba"])
                except (TypeError, ValueError):
                    raise ErrorJuego("La cantidad de monedas debe ser un número.")
                if n > 0:
                    n = min(n, 5000)
                    datos["monedas"] += n
                    a["prueba"] = a.get("prueba", 0) + n
                    msg = f"Modo prueba: +{n} monedas. Tienes {datos['monedas']}."
                else:
                    n = min(a.get("prueba", 0), datos["monedas"])
                    datos["monedas"] -= n
                    a["prueba"] = 0
                    msg = f"Quité {n} monedas de prueba. Tienes {datos['monedas']}."
                return {"mensaje": msg, "xp": 0, "monedas": 0, "logros": []}
            if "ciudad" in d:
                return self._personalizar(datos, d["ciudad"] or {})
            if d.get("mascota") is not None:
                nombre = " ".join(str(d["mascota"]).split())[:20]
                if not nombre:
                    raise ErrorJuego("Escribe un nombre para tu compañero.")
                a["mascota"] = nombre
            return {"mensaje": f"Tu compañero ahora se llama {a.get('mascota', 'Ori')}.", "xp": 0, "monedas": 0, "logros": []}
        return self._cambiar(fn)

    def _personalizar(self, datos: dict, c: dict) -> dict:
        a = datos["ajustes"]
        cambios = []
        if "lugares" in c:
            lug = c["lugares"]
            if not isinstance(lug, dict):
                raise ErrorJuego("Formato de lugares no válido.")
            nuevo = {}
            for item, lista in lug.items():
                if item not in MOVIBLES or not isinstance(lista, list):
                    continue
                tengo = datos["decor"].get(item, 0) + (ARBOLES_GRATIS if item == "arbol" else 0)
                limpio = []
                for pos in lista[:tengo]:
                    if pos is None:
                        limpio.append(None)
                        continue
                    try:
                        x, y = float(pos[0]), float(pos[1])
                    except (TypeError, ValueError, IndexError):
                        raise ErrorJuego("Una posición no es válida.")
                    if not (0 <= x <= 9 and 0 <= y <= 9):
                        raise ErrorJuego("Ese lugar está fuera de la ciudad.")
                    limpio.append([round(x, 2), round(y, 2)])
                nuevo[item] = limpio
            a["lugares"] = nuevo
            cambios.append("objetos")
        if "suelo" in c:
            suelo = str(c["suelo"])
            if suelo not in SUELOS:
                raise ErrorJuego("Ese suelo no existe.")
            if suelo not in a.get("suelos", ["pasto"]) and suelo != "pasto":
                raise ErrorJuego(f"Primero desbloquea el suelo «{SUELOS[suelo]['nombre']}» ({SUELOS[suelo]['costo']} monedas).")
            a["suelo"] = suelo
            cambios.append("suelo")
        if "techos" in c:
            techos = c["techos"] or {}
            if not isinstance(techos, dict):
                raise ErrorJuego("Formato de colores no válido.")
            limpio = {}
            for cat, color in techos.items():
                color = str(color or "").lower()
                if cat in CATEGORIAS and re.fullmatch(r"#[0-9a-f]{6}", color):
                    limpio[cat] = color
            a["techos"] = limpio
            cambios.append("colores")
        if "nombre" in c:
            a["nombre_ciudad"] = " ".join(str(c["nombre"] or "").split())[:24]
            cambios.append("nombre")
        if c.get("restablecer"):
            for k in ("lugares", "techos", "nombre_ciudad"):
                a.pop(k, None)
            a["suelo"] = "pasto"
            return {"mensaje": "Tu ciudad volvió a su diseño original (no perdiste nada de lo comprado).", "xp": 0, "monedas": 0, "logros": []}
        return {"mensaje": "¡Listo! Guardé tu ciudad como la diseñaste." if cambios else "No hubo cambios.", "xp": 0, "monedas": 0, "logros": []}

    # ------------------------------------------------------------ vista completa

    def _vista_habito(self, datos: dict, h: dict, hoy: date) -> dict:
        f_hoy, f_ayer = hoy.isoformat(), (hoy - timedelta(days=1)).isoformat()
        desc = set(datos["descansos"])
        racha = self._racha(h, hoy, desc=desc)
        salvable = self._racha(h, hoy, escudo_pendiente=True, desc=desc) if datos["escudos"] > 0 else racha
        creado = h.get("creado", f_hoy)
        semana = []
        for i in range(6, -1, -1):
            d = hoy - timedelta(days=i)
            f = d.isoformat()
            estado = h["hechos"].get(f) or ("recaida" if f in h.get("recaidas", {}) else "protegido" if f in h.get("protegidos", []) else
                                            "descanso" if f in desc else
                                            "hoy" if d == hoy else "antes" if f < creado else
                                            "fallo" if _toca(h, d) and h["frecuencia"]["tipo"] != "semana" else "libre")
            semana.append({"fecha": f, "dia": DIAS[d.weekday()], "estado": estado})
        xp, mon = self._premio_habito(h, racha, "completo")
        v = {**{k: h[k] for k in ("id", "nombre", "categoria", "dificultad", "frecuencia", "cuando", "minimo", "archivado", "creado")},
             "frecuencia_txt": texto_frecuencia(h["frecuencia"]), "toca_hoy": _toca(h, hoy), "hecho_hoy": h["hechos"].get(f_hoy),
             "hecho_ayer": h["hechos"].get(f_ayer), "racha": racha, "racha_salvable": salvable if salvable > racha else 0,
             "fuerza": self._fuerza(h, hoy, desc), "semana": semana, "tipo": h.get("tipo", "positivo"),
             "meta": h.get("meta", 0), "unidad": h.get("unidad", ""), "cantidad_hoy": h.get("cantidades", {}).get(f_hoy, 0),
             "recaida_hoy": f_hoy in h.get("recaidas", {}), "xp": xp, "monedas": mon, "total": len(h["hechos"])}
        if h["frecuencia"]["tipo"] == "semana":
            lunes = _lunes(hoy)
            v["semana_hechos"] = sum(1 for i in range(7) if (lunes + timedelta(days=i)).isoformat() in h["hechos"])
            v["semana_pide"] = max(0, _necesita(h, lunes, desc))
            v["toca_hoy"] = (v["semana_hechos"] < v["semana_pide"] and f_hoy not in desc) or bool(v["hecho_hoy"])
        elif f_hoy in desc and not v["hecho_hoy"]:
            v["toca_hoy"] = False
            v["descanso_hoy"] = True
        return v

    @staticmethod
    def _etapa(nivel: int) -> dict:
        i = max(k for k, e in enumerate(ETAPAS) if nivel >= e[0])
        sig = ETAPAS[i + 1] if i + 1 < len(ETAPAS) else None
        return {"indice": i, "nombre": ETAPAS[i][1], "desc": ETAPAS[i][2], "siguiente": sig[1] if sig else None,
                "nivel_siguiente": sig[0] if sig else None}

    def _mascota(self, datos: dict, vh: list[dict], hoy: date, hora: int) -> str:
        nombre = datos["ajustes"].get("mascota", "Ori")
        if hoy.isoformat() in datos["descansos"]:
            return "Hoy es tu día de descanso: tus rachas están a salvo. Recarga energía."
        pendientes = [h for h in vh if h["toca_hoy"] and not h["hecho_hoy"] and not h["archivado"] and not h.get("recaida_hoy")]
        hechos = [h for h in vh if h["hecho_hoy"]]
        r = random.Random(f"ori-{hoy.isoformat()}-{len(hechos)}-{hora // 3}")
        if not datos["habitos"]:
            return f"¡Hola! Soy {nombre}. Crea tu primer hábito (o toma una idea de la lista) y empezamos a construir tu ciudad juntos."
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
        desc = set(datos["descansos"])
        dias_activos, d = 0, hoy if datos["dias"].get(hoy.isoformat()) else hoy - timedelta(days=1)
        for _ in range(1500):
            if datos["dias"].get(d.isoformat()):
                dias_activos += 1
            elif d.isoformat() not in desc:
                break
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
        t, clave = self.tema(hoy)
        mt = self.misiones_tema(hoy)
        for m in mt:
            m["hecha"] = datos["tema_hechas"].get(m["id"])
        tema = {"id": t[0], "nombre": t[1], "icono": t[2], "categoria": t[3], "intro": t[4], "cierre": t[5], "estatua": t[6],
                "misiones": mt, "hechas": sum(1 for m in mt if m["hecha"]), "completa": all(m["hecha"] for m in mt),
                "quedan_dias": 6 - hoy.weekday()}
        adviento = None
        if hoy.month == 12:
            abiertas = sorted(int(k) for k in datos["adviento"].get(str(hoy.year), {}))
            adviento = {"abiertas": abiertas, "hoy": hoy.day,
                        "especiales": {str(k): {"nombre": v[1], "icono": v[2], "desc": v[3]} for k, v in ADVIENTO_ESPECIAL.items()}}
        nombres = {_plano(h["nombre"]) for h in datos["habitos"] if not h.get("archivado")}
        ideas = [{"categoria": c, "dificultad": dif, "nombre": n, "cuando": cu, "minimo": mi, "ya": _plano(n) in nombres}
                 for c, dif, n, cu, mi in IDEAS]
        refl = datos["reflexiones"]
        diario = [{"fecha": k, **refl[k], "icono": ANIMOS.get(refl[k]["animo"], "")} for k in sorted(refl)[-14:]][::-1]
        return {
            "hoy": hoy.isoformat(), "hora": ahora.hour, "nivel": nivel, "xp": datos["xp"], "xp_nivel": dentro, "xp_pide": pide,
            "monedas": datos["monedas"], "escudos": datos["escudos"], "dias_activos": dias_activos, "mejor_racha": datos["mejor_racha"],
            "xp_hoy": datos["dias"].get(hoy.isoformat(), 0),
            "habitos": vh, "misiones": {"sugeridas": sug, "propias": propias}, "edificios": edificios, "decor": datos["decor"],
            "logros": logros, "tienda": tienda, "recompensas": datos["recompensas"], "canjes": datos["canjes"][-10:][::-1],
            "aprende": {"pildora": aprende.pildora(hoy), "pildora_leida": bool(dia_aprende.get("pildora")),
                        "preguntas": preguntas, "quiz": dia_aprende.get("quiz")},
            "actividad": actividad, "historial": datos["historial"][-15:][::-1],
            "mascota": self._mascota(datos, vh, hoy, ahora.hour), "mascota_nombre": datos["ajustes"].get("mascota", "Ori"), "monedas_prueba": datos["ajustes"].get("prueba", 0),
            "personal": {"lugares": datos["ajustes"].get("lugares", {}), "suelo": datos["ajustes"].get("suelo", "pasto"),
                         "suelos": datos["ajustes"].get("suelos", ["pasto"]), "techos": datos["ajustes"].get("techos", {}),
                         "nombre": datos["ajustes"].get("nombre_ciudad", ""),
                         "catalogo_suelos": SUELOS, "movibles": list(MOVIBLES), "arboles_gratis": ARBOLES_GRATIS},
            "mascota_etapa": self._etapa(nivel),
            "efectividad": {"7": self._efectividad(datos, hoy, 7), "30": self._efectividad(datos, hoy, 30)},
            "tema": tema, "adviento": adviento, "ideas": ideas, "estatuas": datos["estatuas"][::-1],
            "descansos": [x for x in datos["descansos"] if x >= hoy.isoformat()], "descanso_hoy": hoy.isoformat() in desc,
            "max_descansos": MAX_DESCANSOS_SEMANA, "diario": diario, "diario_hoy": refl.get(hoy.isoformat()), "animos": ANIMOS,
            "ayuntamiento": {"nivel": st["ayuntamiento"], "max": 10,
                             "siguiente": (st["ayuntamiento"] * 2 + 1) if st["ayuntamiento"] < 10 else None},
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
                if h["tipo"] == "negativo":
                    extra += " · PARA DEJAR (marcar = hoy lo evitó" + ("; hoy cayó" if h["recaida_hoy"] else "") + ")"
                if h["meta"]:
                    extra += f" · meta {h['cantidad_hoy']}/{h['meta']} {h['unidad']}".rstrip()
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
        t = e["tema"]
        lineas.append(f"Semana temática: {t['icono']} {t['nombre']} ({t['hechas']}/5; si hace las 5 gana la {t['estatua']} y 60 monedas). Misiones: "
                      + "; ".join(f"{m['id']} «{m['titulo']}»" + (" (hecha)" if m["hecha"] else "") for m in t["misiones"]))
        lineas.append(f"Compañero: {e['mascota_nombre']} ({e['mascota_etapa']['nombre']}). Ayuntamiento nivel {e['ayuntamiento']['nivel']}.")
        ef = {CATEGORIAS[c]["corto"]: v for c, v in e["efectividad"]["30"].items() if v is not None}
        if ef:
            lineas.append("Efectividad de hábitos (30 días): " + ", ".join(f"{k} {v}%" for k, v in ef.items()))
        if e["descansos"]:
            lineas.append("Días de descanso avisados (no rompen rachas): " + ", ".join(e["descansos"]) + (" (hoy es descanso)" if e["descanso_hoy"] else ""))
        lineas.append("Diario de hoy: " + (f"ánimo {e['diario_hoy']['animo']}/5" + (f" — {e['diario_hoy']['texto']}" if e["diario_hoy"]["texto"] else "")
                                           if e["diario_hoy"] else "aún no escribe"))
        if e["adviento"]:
            ad = e["adviento"]
            falta = [n for n in range(1, min(24, ad["hoy"]) + 1) if n not in ad["abiertas"]]
            lineas.append(f"Adviento: {len(ad['abiertas'])}/24 ventanas abiertas" + (f"; puede abrir: {', '.join(map(str, falta))}" if falta else ""))
        if e["estatuas"]:
            lineas.append("Estatuas: " + ", ".join(x["nombre"] for x in e["estatuas"][:10]))
        lineas.append("Ciudad: " + ", ".join(f"{b['edificio']} nivel {b['nivel']}" for b in e["edificios"]))
        if e["recompensas"]:
            lineas.append("Recompensas de la tienda: " + ", ".join(f"{r['nombre']} ({r['costo']} monedas)" for r in e["recompensas"]))
        return "\n".join(lineas)
