"""Rutina del día para «Mi Ciudad»: arma un horario con tus tareas de Google Tasks, tus eventos y tus hábitos.

Reglas (sin IA, gratis y predecible):
- Los eventos del calendario quedan fijos.
- Almuerzo y cena se respetan si caen dentro del día.
- Los hábitos con hora («7:00 pm») van a esa hora; los de la mañana («al levantarme») temprano;
  los de la noche («antes de dormir») al final; el resto, después de las tareas.
- Las tareas van por urgencia (vencidas, hoy, mañana, con fecha, sin fecha), en bloques de 45 min,
  con una pausa de 10 min cada 2 bloques.
Se guarda en CARPETA_DATOS/rutina.json (una rutina por día, últimos 21 días).
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import date, datetime, time, timedelta
from pathlib import Path

_candado = threading.RLock()

TIPOS = {"tarea": "✅", "habito": "🔁", "evento": "📅", "pausa": "☕", "comida": "🍽️", "estudio": "📚", "libre": "⭐"}


class ErrorRutina(ValueError):
    """Dato no válido, explicado en lenguaje simple."""


def _id() -> str:
    return uuid.uuid4().hex[:8]


def _plano(t: str) -> str:
    return (str(t or "").strip().lower().replace("á", "a").replace("é", "e").replace("í", "i")
            .replace("ó", "o").replace("ú", "u"))


def hora(texto) -> time:
    """«7:00 pm», «19:30», «7pm», «7 de la noche» → time."""
    t = _plano(texto).replace(".", "")
    m = re.search(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m|de la manana|de la tarde|de la noche)?", t)
    if not m:
        raise ErrorRutina(f"No entendí la hora «{texto}». Usa HH:MM, por ejemplo 07:30 o 19:00.")
    h, mi, suf = int(m.group(1)), int(m.group(2) or 0), (m.group(3) or "").replace(" ", "")
    if suf in ("pm", "delatarde", "delanoche") and h < 12:
        h += 12
    if suf in ("am", "delamanana") and h == 12:
        h = 0
    if not (0 <= h <= 23 and 0 <= mi <= 59):
        raise ErrorRutina(f"Hora no válida: «{texto}».")
    return time(h, mi)


def _hora_en_texto(texto: str) -> time | None:
    t = _plano(texto)
    if not re.search(r"\d{1,2}(:\d{2})?\s*(am|pm|a\.? ?m|p\.? ?m|h\b|hrs|de la)|\b\d{1,2}:\d{2}\b", t):
        return None
    try:
        return hora(t)
    except ErrorRutina:
        return None


def _momento(cuando: str) -> str:
    t = _plano(cuando)
    if any(p in t for p in ("levant", "despert", "desayun", "manana temprano", "al empezar el dia")):
        return "manana"
    if any(p in t for p in ("dormir", "acostar", "noche", "cena", "cenar")):
        return "noche"
    if any(p in t for p in ("almuerz", "almorzar")):
        return "almuerzo"
    return ""


def _min(t: time) -> int:
    return t.hour * 60 + t.minute


def _hhmm(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


class Agenda:
    """Línea de tiempo en minutos con huecos libres."""

    def __init__(self, inicio: int, fin: int):
        self.inicio, self.fin = inicio, fin
        self.ocupado: list[tuple[int, int]] = []

    def ocupar(self, a: int, b: int) -> None:
        self.ocupado.append((a, b))
        self.ocupado.sort()

    def libre(self, a: int, b: int) -> bool:
        return self.inicio <= a and b <= self.fin and all(b <= x or a >= y for x, y in self.ocupado)

    def huecos(self) -> list[tuple[int, int]]:
        res, cur = [], self.inicio
        for x, y in self.ocupado:
            if y <= cur:
                continue
            if x > cur:
                res.append((cur, min(x, self.fin)))
            cur = max(cur, y)
        if cur < self.fin:
            res.append((cur, self.fin))
        return [(a, b) for a, b in res if b > a]

    def primer_hueco(self, dur: int, desde: int | None = None, al_final: bool = False) -> int | None:
        hs = self.huecos()
        if al_final:
            for a, b in reversed(hs):
                if b - a >= dur:
                    return b - dur
            return None
        for a, b in hs:
            a = max(a, desde or a)
            if b - a >= dur:
                return a
        return None


def armar(dia: date, ahora: datetime, tareas: list, eventos: list, habitos: list[dict], opciones: dict | None = None) -> dict:
    """Devuelve {"bloques": [...], "resumen": str, "sin_lugar": [...]} sin guardar nada."""
    o = opciones or {}
    desde = hora(o["desde"]) if o.get("desde") else None
    hasta = hora(o["hasta"]) if o.get("hasta") else time(22, 0)
    max_tareas = max(0, min(12, int(o.get("max_tareas") or 6)))
    dur = max(20, min(120, int(o.get("minutos") or 45)))
    inicio = _min(desde) if desde else 7 * 60
    if dia == ahora.date():
        ya = ahora.hour * 60 + ahora.minute
        ya = ya + (15 - ya % 15) % 15
        inicio = max(inicio, ya)
    fin = _min(hasta)
    if fin - inicio < 30:
        raise ErrorRutina("Queda muy poco tiempo en el día para armar una rutina. Prueba con la de mañana.")
    ag = Agenda(inicio, fin)
    bloques: list[dict] = []

    def poner(a: int, d: int, titulo: str, tipo: str, **extra) -> None:
        ag.ocupar(a, a + d)
        bloques.append({"id": _id(), "inicio": _hhmm(a), "fin": _hhmm(a + d), "titulo": titulo[:120], "tipo": tipo,
                        "hecho": False, **extra})

    # 1. eventos fijos
    for e in eventos:
        if getattr(e, "todo_el_dia", False) or getattr(e, "creado_por_organizador", False):
            continue
        a = max(inicio, e.inicio.hour * 60 + e.inicio.minute) if e.inicio.date() == dia else inicio
        b = min(fin, e.fin.hour * 60 + e.fin.minute) if e.fin.date() == dia else fin
        if b > a:
            poner(a, b - a, e.titulo, "evento", ref=e.id)
    # 2. comidas
    for nombre, a, d in (("Almuerzo", 13 * 60, 60), ("Cena", 20 * 60, 30)):
        if ag.libre(a, a + d):
            poner(a, d, nombre, "comida")
    # 3. hábitos con hora o momento
    sueltos, noche = [], []
    for h in habitos:
        d = {"facil": 15, "media": 30, "dificil": 45}.get(h.get("dificultad"), 30)
        extra = {"ref": h["id"], "categoria": h.get("categoria"), "nota": h.get("cuando") or ""}
        t = _hora_en_texto(h.get("cuando") or "")
        if t and ag.libre(_min(t), _min(t) + d):
            poner(_min(t), d, h["nombre"], "habito", **extra)
            continue
        mom = _momento(h.get("cuando") or "")
        if mom == "manana":
            a = ag.primer_hueco(d)
            if a is not None and a < 11 * 60:
                poner(a, d, h["nombre"], "habito", **extra)
                continue
        if mom == "almuerzo":
            a = ag.primer_hueco(d, desde=14 * 60)
            if a is not None:
                poner(a, d, h["nombre"], "habito", **extra)
                continue
        (noche if mom == "noche" else sueltos).append((h, d, extra))
    for h, d, extra in noche:
        a = ag.primer_hueco(d, al_final=True)
        if a is not None:
            poner(a, d, h["nombre"], "habito", **extra)
        else:
            sueltos.append((h, d, extra))

    # 4. tareas por urgencia
    def urgencia(t):
        if t.vence is None:
            return (4, date.max, t.titulo.lower())
        if t.vence < dia:
            return (0, t.vence, "")
        if t.vence == dia:
            return (1, t.vence, "")
        return (2 if t.vence == dia + timedelta(days=1) else 3, t.vence, "")
    lista = sorted(tareas, key=urgencia)
    elegidas, sin_lugar = lista[:max_tareas], []
    seguidos = 0
    for t in elegidas:
        a = ag.primer_hueco(dur)
        d = dur
        if a is None:
            a = ag.primer_hueco(25)
            if a is None:
                sin_lugar.append(t.titulo)
                continue
            hueco_fin = next(y for x, y in ag.huecos() if x <= a < y)
            d = min(dur, hueco_fin - a)
        nota = ("Vencida: sácala de encima." if t.vence and t.vence < dia else "Vence hoy." if t.vence == dia
                else "Vence mañana." if t.vence == dia + timedelta(days=1) else "")
        poner(a, d, t.titulo, "tarea", ref=f"{t.lista_id}:{t.id}", nota=nota, lista=t.lista)
        seguidos += 1
        if seguidos >= 2:
            p = a + d
            if ag.libre(p, p + 10) and ag.primer_hueco(25, desde=p + 10) is not None:
                poner(p, 10, "Pausa", "pausa", nota="Agua, estírate, mira lejos.")
                seguidos = 0
    sin_lugar += [t.titulo for t in lista[max_tareas:]][:10]
    # 5. hábitos sin momento
    for h, d, extra in sueltos:
        a = ag.primer_hueco(d)
        if a is not None:
            poner(a, d, h["nombre"], "habito", **extra)
        else:
            sin_lugar.append(h["nombre"])

    bloques.sort(key=lambda b: b["inicio"])
    n_t = sum(1 for b in bloques if b["tipo"] == "tarea")
    n_h = sum(1 for b in bloques if b["tipo"] == "habito")
    urg = sum(1 for t in tareas if t.vence and t.vence <= dia)
    if not tareas and not habitos:
        resumen = "No tienes tareas pendientes ni hábitos para este día. Puedes agregar bloques propios o descansar."
    else:
        resumen = (f"Acomodé {n_t} tarea{'s' if n_t != 1 else ''} y {n_h} hábito{'s' if n_h != 1 else ''} entre "
                   f"{_hhmm(inicio)} y {_hhmm(fin)}" + (f", empezando por {urg} urgente{'s' if urg != 1 else ''}" if urg else "") + ".")
        if sin_lugar:
            resumen += f" No entraron: {', '.join(sin_lugar[:5])}" + ("…" if len(sin_lugar) > 5 else "") + "."
    return {"bloques": bloques, "resumen": resumen, "sin_lugar": sin_lugar, "desde": _hhmm(inicio), "hasta": _hhmm(fin)}


class Rutinas:
    def __init__(self, carpeta: Path):
        self.archivo = carpeta / "rutina.json"

    def cargar(self) -> dict:
        with _candado:
            return json.loads(self.archivo.read_text(encoding="utf-8")) if self.archivo.exists() else {}

    def _guardar(self, datos: dict) -> None:
        with _candado:
            claves = sorted(datos)[-21:]
            datos = {k: datos[k] for k in claves}
            self.archivo.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.archivo.with_suffix(".tmp")
            tmp.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.archivo)

    def del_dia(self, dia: date) -> dict | None:
        return self.cargar().get(dia.isoformat())

    def guardar(self, dia: date, r: dict, origen: str = "auto") -> dict:
        with _candado:
            datos = self.cargar()
            previa = datos.get(dia.isoformat()) or {}
            r = {**r, "fecha": dia.isoformat(), "origen": origen, "creada": datetime.now().isoformat(timespec="minutes"),
                 "calendario": previa.get("calendario", [])}
            datos[dia.isoformat()] = r
            self._guardar(datos)
            return r

    def bloques_propios(self, dia: date, bloques: list[dict], resumen: str = "") -> dict:
        """Rutina armada a mano (o por Claude): valida y ordena los bloques."""
        if not isinstance(bloques, list) or not bloques:
            raise ErrorRutina("Envía al menos un bloque con inicio, fin y título.")
        if len(bloques) > 40:
            raise ErrorRutina("Máximo 40 bloques por día.")
        limpios = []
        for b in bloques:
            a, f = hora(b.get("inicio", "")), hora(b.get("fin", ""))
            if _min(f) <= _min(a):
                raise ErrorRutina(f"El bloque «{b.get('titulo', '')}» termina antes de empezar.")
            titulo = str(b.get("titulo") or "").strip()[:120]
            if not titulo:
                raise ErrorRutina("Cada bloque necesita un título.")
            tipo = _plano(b.get("tipo")) or "libre"
            tipo = {"tareas": "tarea", "habitos": "habito", "hábito": "habito", "descanso": "pausa", "estudiar": "estudio"}.get(tipo, tipo)
            if tipo not in TIPOS:
                tipo = "libre"
            limpios.append({"id": _id(), "inicio": _hhmm(_min(a)), "fin": _hhmm(_min(f)), "titulo": titulo, "tipo": tipo,
                            "hecho": False, "nota": str(b.get("nota") or "")[:200], **({"ref": str(b["ref"])} if b.get("ref") else {})})
        limpios.sort(key=lambda x: x["inicio"])
        return self.guardar(dia, {"bloques": limpios, "resumen": resumen or f"Rutina con {len(limpios)} bloques.", "sin_lugar": []}, "propia")

    def marcar(self, dia: date, bloque_id: str, hecho: bool = True) -> tuple[dict, dict]:
        with _candado:
            datos = self.cargar()
            r = datos.get(dia.isoformat())
            if not r:
                raise ErrorRutina("No hay rutina para ese día.")
            b = next((x for x in r["bloques"] if x["id"] == bloque_id or _plano(x["titulo"]) == _plano(bloque_id)), None)
            if not b:
                raise ErrorRutina("No encontré ese bloque en la rutina.")
            b["hecho"] = bool(hecho)
            self._guardar(datos)
            return r, b

    def quitar(self, dia: date, bloque_id: str) -> dict:
        with _candado:
            datos = self.cargar()
            r = datos.get(dia.isoformat())
            if not r:
                raise ErrorRutina("No hay rutina para ese día.")
            antes = len(r["bloques"])
            r["bloques"] = [x for x in r["bloques"] if x["id"] != bloque_id]
            if len(r["bloques"]) == antes:
                raise ErrorRutina("No encontré ese bloque.")
            self._guardar(datos)
            return r

    def borrar(self, dia: date) -> dict | None:
        with _candado:
            datos = self.cargar()
            r = datos.pop(dia.isoformat(), None)
            self._guardar(datos)
            return r

    def poner_calendario_ids(self, dia: date, ids: list[str]) -> None:
        with _candado:
            datos = self.cargar()
            if dia.isoformat() in datos:
                datos[dia.isoformat()]["calendario"] = ids
                self._guardar(datos)

    @staticmethod
    def avance(r: dict | None) -> dict:
        if not r:
            return {"total": 0, "hechos": 0, "completa": False}
        cuentan = [b for b in r["bloques"] if b["tipo"] not in ("evento", "comida", "pausa")]
        hechos = sum(1 for b in cuentan if b["hecho"])
        return {"total": len(cuentan), "hechos": hechos, "completa": bool(cuentan) and hechos == len(cuentan)}

    @staticmethod
    def texto(r: dict | None, dia: date) -> str:
        if not r:
            return f"No hay rutina para el {dia.isoformat()}. Puedes crearla con crear_rutina (automática) o guardar_rutina (bloques propios)."
        av = Rutinas.avance(r)
        lineas = [f"RUTINA del {dia.isoformat()} ({av['hechos']}/{av['total']} cumplidos): {r.get('resumen', '')}"]
        for b in r["bloques"]:
            lineas.append(f"- {b['inicio']}-{b['fin']} {TIPOS.get(b['tipo'], '')} {b['titulo']} [{b['tipo']}, id={b['id']}]"
                          + (" ✔ hecho" if b["hecho"] else "") + (f" — {b['nota']}" if b.get("nota") else ""))
        return "\n".join(lineas)
