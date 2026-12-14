"""«Mi Oficina IA»: 8 agentes con su escritorio, tareas, entregas y mensajes.

El cerebro de los agentes es Claude (el plan del usuario, sin API de pago): Claude entra por el conector
/mcp-oficina/<token>, lee las tareas de cada agente, hace el trabajo y deja la entrega para que el usuario la revise.
Dos agentes además trabajan solos, sin IA: Tomás lee los pendientes reales (Google Tasks / Calendar) y Lucía
calcula cómo van tus finanzas personales (hoja «FINANZAS PAULO»).
"""
from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path

ESTADOS_TAREA = ("pendiente", "en_curso", "revision", "hecha")
NOMBRE_ESTADO = {"pendiente": "Por hacer", "en_curso": "Trabajando", "revision": "Para revisar", "hecha": "Hecha"}
MAX_TAREAS = 300
MAX_ENTREGAS = 200
MAX_MENSAJES = 400
MAX_TEXTO = 20000

AGENTES = [
    {"id": "vera", "nombre": "Vera", "rol": "Productora de ANIME ZONE (Black Clover)", "equipo": "Contenido automatizado", "emoji": "🎬",
     "color": "#ef4444", "pelo": "#7c2d12", "piel": "#f1c7a3", "anime": True,
     "mision": "Producir ANIME ZONE: videos verticales sobre el lore de Black Clover para YouTube Shorts (ANIME ZONE Oficial), "
               "TikTok (clover.zone4) e Instagram Reels (cloverzone.oficial). Solo Black Clover: no propone otros nichos, "
               "CPM/RPM, otros canales ni otros temas, salvo que Paulo lo pida.",
     "hace": ["2 videos diarios: 6:00 PM y 8:00 PM (hora de Lima), hechos un día antes",
              "Cada video dura mínimo 1 minuto: gancho al inicio, dato sorprendente y pregunta final",
              "Voz Brian de ElevenLabs",
              "Título, texto con hashtags, hora y redes de cada video",
              "Se publican con Buffer solo después del ok de Paulo"],
     "herramientas": ["Claude (canal «vera-youtube» de Claude Duet)", "ElevenLabs (voz Brian)", "Buffer (programar en las 3 redes)"],
     "inicio": []},
    {"id": "tomas", "nombre": "Tomás", "rol": "Jefe de pendientes", "equipo": "Organización", "emoji": "📋",
     "color": "#0ea5e9", "pelo": "#1f2937", "piel": "#d9a77e", "auto": "pendientes",
     "mision": "Vigilar tus pendientes reales de Google Tasks y Calendar: te dice qué está vencido, qué toca hoy y mañana, "
               "y te propone por dónde empezar.",
     "hace": ["Reporte automático de tareas vencidas, de hoy y de mañana", "Tus próximos eventos", "Orden sugerido para avanzar",
              "Avisos cuando algo se te pasa"],
     "herramientas": ["Google Tasks y Calendar (vía Orga)", "Claude para planificar contigo"],
     "inicio": [("Plan para limpiar lo vencido", "Revisa mis pendientes reales y arma un plan corto para ponerme al día con lo vencido.")]},
    {"id": "lucia", "nombre": "Lucía", "rol": "Analista de finanzas", "equipo": "Finanzas", "emoji": "💰",
     "color": "#16a34a", "pelo": "#4a2511", "piel": "#e8b892", "auto": "finanzas",
     "mision": "Avisarte cómo van tus finanzas personales (tu hoja «FINANZAS PAULO»): cuánto gastas, en qué, "
               "tus presupuestos, tu ahorro y alertas cuando algo se sale de lo normal. No ve las cuentas del colegio.",
     "hace": ["Reporte automático de tus gastos del mes", "Comparación con el mes anterior y proyección",
              "Control de tus presupuestos por categoría", "Avance de tu ahorro y alertas para ahorrar"],
     "herramientas": ["Hoja «FINANZAS PAULO» (Registro, Presupuestos, Ahorro)", "Claude para analizar contigo"],
     "inicio": [("Revisión del mes", "Analiza mis gastos personales del mes y dame 3 acciones concretas para gastar menos y ahorrar más.")]},
    {"id": "nico", "nombre": "Nico", "rol": "Cazadora de nichos", "equipo": "Marketing", "emoji": "🔎",
     "color": "#efe4cf", "pelo": "#8a4a24", "piel": "#e6b994",
     "look": {"pelo": "largo", "lentes": True, "ropa": "polera", "pantalon": "#0b0b0f", "zapatillas": "#f8fafc"},
     "mision": "Encontrar nichos y oportunidades donde la IA te da ventaja para ganar dinero desde Perú: qué se busca, "
               "quién paga y cuánta competencia hay.",
     "hace": ["Nichos con demanda real", "Competencia y precios", "Pruebas rápidas para validar", "Ranking de oportunidades"],
     "herramientas": ["Claude", "Búsqueda web", "Google Trends"],
     "inicio": [("Top 5 oportunidades con IA en Perú", "Investiga y ordena 5 oportunidades para ganar dinero con IA desde Perú: qué es, cuánto se puede ganar, cuánto cuesta empezar, qué tan difícil es y el primer paso.")]},
    {"id": "sofia", "nombre": "Sofía", "rol": "Servicios freelance con IA", "equipo": "Marketing", "emoji": "🧑‍💻",
     "color": "#ec4899", "pelo": "#78350f", "piel": "#f3d2b3",
     "mision": "Convertir lo que haces con Claude en servicios que se cobran: redacción, páginas web, automatizaciones, "
               "análisis de datos. Define la oferta, el precio y dónde conseguir clientes.",
     "hace": ["Servicios que puedes vender ya", "Precios en soles y dólares", "Dónde encontrar clientes (Workana, Fiverr, LinkedIn)",
              "Mensajes para conseguir el primer cliente"],
     "herramientas": ["Claude", "Búsqueda web", "Plataformas freelance"],
     "inicio": [("Mi primera oferta de servicio", "Diseña 3 servicios que puedo ofrecer con Claude (lo que ya sé hacer: apps, Excel, finanzas), con precio, entregable y un mensaje para ofrecerlo.")]},
    {"id": "diego", "nombre": "Diego", "rol": "Productos digitales", "equipo": "Marketing", "emoji": "📦",
     "color": "#f59e0b", "pelo": "#292524", "piel": "#dba57a",
     "mision": "Crear productos digitales que se venden solos: plantillas, guías, mini-cursos, paquetes de prompts y "
               "mini-apps hechas con Claude.",
     "hace": ["Ideas de productos con demanda", "Contenido del producto listo para vender", "Precio y dónde venderlo (Hotmart, Gumroad)",
              "Página de venta"],
     "herramientas": ["Claude", "Canva", "Hotmart / Gumroad"],
     "inicio": [("3 productos digitales para lanzar", "Propón 3 productos digitales que pueda crear en una semana con Claude (por ejemplo, plantilla de finanzas para colegios), con precio, público y plan de lanzamiento.")]},
    {"id": "ana", "nombre": "Ana", "rol": "Videos virales de IA", "equipo": "Contenido automatizado", "emoji": "📱",
     "color": "#14b8a6", "pelo": "#1c1917", "piel": "#eac09b",
     "mision": "Crear videos cortos y virales sobre inteligencia artificial para TikTok, Instagram Reels y YouTube Shorts: "
               "herramientas nuevas, trucos con IA, noticias y tutoriales rápidos. Escribe guiones con gancho fuerte, textos "
               "en pantalla, descripciones y hashtags, y busca cómo monetizar (afiliados de herramientas de IA, patrocinios).",
     "hace": ["Ideas de videos virales de IA", "Guiones de 30 a 60 segundos con gancho en los primeros 3 segundos",
              "Descripción, hashtags y mejor hora para publicar", "Afiliados de herramientas de IA para monetizar"],
     "herramientas": ["Claude", "TikTok / Instagram / YouTube Shorts", "CapCut", "Programas de afiliados de IA"],
     "inicio": [("10 ideas de videos virales de IA", "10 ideas de videos cortos sobre IA que estén en tendencia, con gancho de 3 segundos, guion breve y hashtags."),
                ("Plan de 30 días en TikTok e Instagram", "Calendario de 30 días de videos de IA, con 2 programas de afiliados de herramientas de IA para monetizarlo.")]},
    {"id": "leo", "nombre": "Luis", "rol": "Analista de finanzas del colegio", "equipo": "Finanzas", "emoji": "🏫",
     "color": "#8b9099", "pelo": "#141414", "piel": "#d6a37d", "auto": "colegio",
     "look": {"pelo": "flequillo", "lentes": True, "marco": "#111111", "vidrio": "rgba(253,230,138,.25)",
              "ropa": "abrigo", "solapa": "#6b7079", "pantalon": "#374151", "zapatillas": "#1f2937"},
     "mision": "Analizar cada día las finanzas y los movimientos del colegio en tu Google Sheets «FINANZAS COLEGIO 2026»: "
               "qué entró, qué salió, cómo va el mes y el año, y avisarte cuando algo se sale de lo normal.",
     "hace": ["Movimientos del día: cobros y gastos", "Resumen de la semana y del mes", "Comparación con el mes anterior",
              "Alertas: gastos fuera de lo normal, días sin registrar, meses en pérdida", "Balance del año y margen"],
     "herramientas": ["Claude", "Google Sheets «FINANZAS COLEGIO 2026»", "ColegioFinanzas"],
     "inicio": [("Análisis de los movimientos del colegio", "Revisa con reporte_colegio los movimientos del día, la semana y el mes del colegio y dame 3 acciones concretas para mejorar el resultado.")]},
]
POR_ID = {a["id"]: a for a in AGENTES}

_candado = threading.RLock()
ESTADOS_ANIME = ("haciendo", "esperando_ok", "programado", "publicado", "error")
NOMBRE_ANIME = {"haciendo": "Haciendo los videos de mañana", "esperando_ok": "Esperando el ok de Paulo",
                "programado": "Programados", "publicado": "Publicados", "error": "Hubo un problema"}


class ErrorOficina(Exception):
    """Mensaje que se muestra tal cual."""


def _ahora() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _id() -> str:
    return uuid.uuid4().hex[:8]


def _plano(t: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFD", str(t or "").lower())
    return "".join(c for c in t if unicodedata.category(c) != "Mn").strip()


def agente_de(texto) -> dict:
    """Acepta id, nombre o rol («vera», «Vera», «youtube», «finanzas»…)."""
    p = _plano(texto)
    if not p:
        raise ErrorOficina("Indica el agente (por ejemplo «vera»).")
    for a in AGENTES:
        if p in (a["id"], _plano(a["nombre"])) or p == _plano(a["rol"]) or p == _plano(a["equipo"]):
            return a
    for a in AGENTES:
        if p in _plano(a["rol"]) or p in _plano(a["equipo"]):
            return a
    raise ErrorOficina(f"No hay un agente «{texto}». Agentes: " + ", ".join(f"{a['id']} ({a['rol']})" for a in AGENTES))


class Oficina:
    def __init__(self, carpeta: Path):
        self.archivo = Path(carpeta) / "oficina.json"

    # ------------------------------------------------------------ datos

    def cargar(self) -> dict:
        with _candado:
            datos = json.loads(self.archivo.read_text(encoding="utf-8")) if self.archivo.exists() else {}
        for k, v in (("tareas", []), ("entregas", []), ("mensajes", []), ("pausa", {}), ("visto", {}), ("anime", {})):
            datos.setdefault(k, v)
        if not datos.get("sembrada"):
            datos["sembrada"] = True
            for a in AGENTES:
                for titulo, detalle in a["inicio"]:
                    datos["tareas"].append(self._nueva_tarea(a["id"], titulo, detalle, "oficina"))
            with _candado:
                self._guardar(datos)
        return datos

    def _guardar(self, datos: dict) -> None:
        datos["tareas"] = datos["tareas"][-MAX_TAREAS:]
        datos["entregas"] = datos["entregas"][-MAX_ENTREGAS:]
        datos["mensajes"] = datos["mensajes"][-MAX_MENSAJES:]
        tmp = self.archivo.with_suffix(".tmp")
        tmp.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.archivo)

    def _cambiar(self, fn):
        with _candado:
            datos = self.cargar()
            res = fn(datos)
            self._guardar(datos)
            return res

    @staticmethod
    def _nueva_tarea(agente: str, titulo: str, detalle: str, origen: str) -> dict:
        t = _ahora()
        return {"id": _id(), "agente": agente, "titulo": titulo, "detalle": detalle, "estado": "pendiente",
                "origen": origen, "creada": t, "actualizada": t}

    @staticmethod
    def _tarea(datos: dict, ref: str) -> dict:
        p = _plano(ref)
        t = next((x for x in datos["tareas"] if x["id"] == ref), None) or \
            next((x for x in datos["tareas"] if _plano(x["titulo"]) == p and x["estado"] != "hecha"), None)
        if not t:
            raise ErrorOficina("No encontré esa tarea (usa su id de ver_oficina o ver_agente).")
        return t

    # ------------------------------------------------------------ acciones

    def crear_tarea(self, agente, titulo, detalle="", origen="tú") -> dict:
        a = agente_de(agente)
        titulo = " ".join(str(titulo or "").split())[:140]
        if not titulo:
            raise ErrorOficina("Escribe qué debe hacer el agente.")

        def fn(datos):
            if sum(1 for t in datos["tareas"] if t["estado"] != "hecha") >= 120:
                raise ErrorOficina("Hay demasiadas tareas abiertas. Cierra o borra algunas primero.")
            t = self._nueva_tarea(a["id"], titulo, str(detalle or "").strip()[:4000], origen)
            datos["tareas"].append(t)
            return t
        return self._cambiar(fn)

    def mover_tarea(self, ref, estado) -> dict:
        if estado not in ESTADOS_TAREA:
            raise ErrorOficina("Estado no válido: usa pendiente, en_curso, revision o hecha.")

        def fn(datos):
            t = self._tarea(datos, ref)
            t["estado"], t["actualizada"] = estado, _ahora()
            return t
        return self._cambiar(fn)

    def editar_tarea(self, ref, titulo=None, detalle=None, agente=None) -> dict:
        def fn(datos):
            t = self._tarea(datos, ref)
            if titulo is not None and str(titulo).strip():
                t["titulo"] = " ".join(str(titulo).split())[:140]
            if detalle is not None:
                t["detalle"] = str(detalle).strip()[:4000]
            if agente:
                t["agente"] = agente_de(agente)["id"]
            t["actualizada"] = _ahora()
            return t
        return self._cambiar(fn)

    def borrar_tarea(self, ref) -> dict:
        def fn(datos):
            t = self._tarea(datos, ref)
            datos["tareas"].remove(t)
            return t
        return self._cambiar(fn)

    def entregar(self, agente, titulo, contenido, tarea=None) -> dict:
        a = agente_de(agente)
        titulo = " ".join(str(titulo or "").split())[:160]
        contenido = str(contenido or "").strip()
        if not titulo or not contenido:
            raise ErrorOficina("La entrega necesita título y contenido.")
        if len(contenido) > MAX_TEXTO:
            contenido = contenido[:MAX_TEXTO] + "\n\n…(recortado)"

        def fn(datos):
            t = self._tarea(datos, tarea) if tarea else None
            e = {"id": _id(), "agente": a["id"], "tarea": t["id"] if t else None, "titulo": titulo, "contenido": contenido,
                 "estado": "revision", "comentario": "", "creada": _ahora()}
            datos["entregas"].append(e)
            if t:
                t["estado"], t["actualizada"] = "revision", _ahora()
            return e
        return self._cambiar(fn)

    def revisar(self, ref, aprobar: bool, comentario="") -> dict:
        def fn(datos):
            e = next((x for x in datos["entregas"] if x["id"] == ref), None)
            if not e:
                raise ErrorOficina("No encontré esa entrega.")
            e["estado"] = "aprobada" if aprobar else "cambios"
            e["comentario"] = str(comentario or "").strip()[:2000]
            e["revisada"] = _ahora()
            t = next((x for x in datos["tareas"] if x["id"] == e.get("tarea")), None)
            if t:
                t["estado"], t["actualizada"] = ("hecha" if aprobar else "pendiente"), _ahora()
                if not aprobar and e["comentario"]:
                    t["detalle"] = (t["detalle"] + f"\n\nCambios pedidos: {e['comentario']}").strip()
            if not aprobar and not t:
                datos["tareas"].append(self._nueva_tarea(e["agente"], f"Corregir: {e['titulo']}"[:140],
                                                         e["comentario"] or "Revisa la entrega y mejórala.", "tú"))
            return e
        return self._cambiar(fn)

    def borrar_entrega(self, ref) -> dict:
        def fn(datos):
            e = next((x for x in datos["entregas"] if x["id"] == ref), None)
            if not e:
                raise ErrorOficina("No encontré esa entrega.")
            datos["entregas"].remove(e)
            return e
        return self._cambiar(fn)

    def mensaje(self, agente, texto, de="tu") -> dict:
        a = agente_de(agente)
        texto = str(texto or "").strip()[:4000]
        if not texto:
            raise ErrorOficina("Escribe el mensaje.")

        def fn(datos):
            m = {"id": _id(), "agente": a["id"], "de": "tu" if de == "tu" else "agente", "texto": texto, "fecha": _ahora(),
                 "leido": de != "tu"}
            if de != "tu":   # el agente responde: los mensajes del usuario quedan leídos
                for x in datos["mensajes"]:
                    if x["agente"] == a["id"] and x["de"] == "tu":
                        x["leido"] = True
            datos["mensajes"].append(m)
            return m
        return self._cambiar(fn)

    def pausar(self, agente, pausa: bool) -> dict:
        a = agente_de(agente)

        def fn(datos):
            datos["pausa"][a["id"]] = bool(pausa)
            return {"agente": a["id"], "pausa": bool(pausa)}
        return self._cambiar(fn)

    def marcar_visto(self, agente) -> None:
        a = agente_de(agente)

        def fn(datos):
            datos["visto"][a["id"]] = _ahora()
        self._cambiar(fn)

    # ------------------------------------------------------------ ANIME ZONE (estado diario de Vera, lo manda Claude)

    def actualizar_estado_vera(self, fecha, estado, videos=None, nota="") -> dict:
        fecha = str(fecha or "").strip()
        try:
            date.fromisoformat(fecha)
        except ValueError:
            raise ErrorOficina("La fecha debe ser AAAA-MM-DD (por ejemplo 2026-12-15).") from None
        estado = str(estado or "").strip().lower()
        if estado not in ESTADOS_ANIME:
            raise ErrorOficina("Estado no válido. Usa: " + ", ".join(ESTADOS_ANIME) + ".")
        if videos is None:
            videos = []
        if not isinstance(videos, list) or len(videos) > 10:
            raise ErrorOficina("«videos» debe ser una lista (máximo 10).")
        limpios = []
        for i, v in enumerate(videos, 1):
            if not isinstance(v, dict):
                raise ErrorOficina(f"El video {i} debe tener título, texto, hora, redes y duración.")
            titulo = " ".join(str(v.get("titulo") or "").split())[:150]
            if not titulo:
                raise ErrorOficina(f"Falta el título del video {i}.")
            redes = v.get("redes") or []
            if isinstance(redes, str):
                redes = [r for r in re.split(r"[,/]", redes)]
            redes = [" ".join(str(r).split())[:40] for r in redes if str(r).strip()][:6]
            try:
                dur = int(round(float(v.get("duracion") if v.get("duracion") is not None else v.get("duracion_segundos") or 0)))
            except (TypeError, ValueError):
                dur = 0
            limpios.append({"titulo": titulo, "texto": str(v.get("texto") or "").strip()[:3000],
                            "hora": " ".join(str(v.get("hora") or "").split())[:20], "redes": redes, "duracion": max(0, min(dur, 3600))})
        entrada = {"fecha": fecha, "estado": estado, "videos": limpios, "nota": " ".join(str(nota or "").split())[:500], "cuando": _ahora()}

        def fn(datos):
            an = datos["anime"]
            an["actual"] = entrada
            an.setdefault("dias", {})[fecha] = entrada
            hist = an.setdefault("historial", [])
            hist.append(entrada)
            del hist[:-300]
            dias = an["dias"]
            for f in sorted(dias)[:-60]:
                dias.pop(f, None)
            return entrada
        return self._cambiar(fn)

    def estado_vera(self) -> dict:
        an = self.cargar()["anime"]
        dias = an.get("dias", {})
        publicados = [dias[f] for f in sorted(dias, reverse=True) if dias[f]["estado"] == "publicado"][:30]
        return {"actual": an.get("actual"), "publicados": publicados, "eventos": list(reversed(an.get("historial", [])))[:15],
                "estados": NOMBRE_ANIME}

    def texto_vera(self) -> str:
        e = self.estado_vera()
        x = e["actual"]
        if not x:
            return "ANIME ZONE: todavía no hay estado guardado. Usa actualizar_estado_vera para registrarlo."
        lineas = [f"ANIME ZONE · {x['fecha']} · {NOMBRE_ANIME[x['estado']]} (actualizado {x['cuando']})" + (f" · Nota: {x['nota']}" if x["nota"] else "")]
        for i, v in enumerate(x["videos"], 1):
            lineas.append(f"{i}. «{v['titulo']}» · {v['hora'] or 'sin hora'} · {', '.join(v['redes']) or 'sin redes'} · {v['duracion']} s\n   {v['texto'][:400]}")
        if e["publicados"]:
            lineas.append("Publicado por día: " + "; ".join(f"{p['fecha']}: {len(p['videos'])} videos" for p in e["publicados"][:10]))
        return "\n".join(lineas)

    # ------------------------------------------------------------ vista

    def estado(self, reportes: dict | None = None) -> dict:
        datos = self.cargar()
        reportes = reportes or {}
        agentes = []
        for a in AGENTES:
            ts = [t for t in datos["tareas"] if t["agente"] == a["id"]]
            es = [e for e in datos["entregas"] if e["agente"] == a["id"]]
            ms = [m for m in datos["mensajes"] if m["agente"] == a["id"]]
            en_curso = next((t for t in ts if t["estado"] == "en_curso"), None)
            revision = [e for e in es if e["estado"] == "revision"]
            pend = [t for t in ts if t["estado"] == "pendiente"]
            anime = datos["anime"].get("actual") if a.get("anime") else None
            if datos["pausa"].get(a["id"]):
                estado, frase = "pausa", "En pausa"
            elif anime and anime["estado"] == "esperando_ok":
                estado, frase = "revision", "Pedido para Paulo: revisa los videos de mañana"
            elif anime and anime["estado"] == "error":
                estado, frase = "alerta", "ANIME ZONE: " + (anime["nota"] or "hubo un problema")
            elif anime and anime["estado"] == "haciendo":
                estado, frase = "trabajando", "Haciendo los videos de mañana"
            elif revision:
                estado, frase = "revision", f"Te dejé {len(revision)} {'entrega' if len(revision) == 1 else 'entregas'} para revisar"
            elif en_curso:
                estado, frase = "trabajando", f"Trabajando en «{en_curso['titulo']}»"
            elif a.get("auto") and reportes.get(a["id"], {}).get("alerta"):
                estado, frase = "alerta", reportes[a["id"]]["alerta"]
            elif pend:
                estado, frase = "encargos", f"{len(pend)} {'encargo' if len(pend) == 1 else 'encargos'} esperando"
            else:
                estado, frase = "libre", "Libre: dame un encargo"
            ultimo = max(es, key=lambda e: e["creada"]) if es else None
            agentes.append({**{k: a[k] for k in ("id", "nombre", "rol", "equipo", "emoji", "color", "pelo", "piel", "mision", "hace", "herramientas")}, "look": a.get("look") or {},
                            "auto": a.get("auto"), "estado": estado, "frase": frase, "pausa": bool(datos["pausa"].get(a["id"])),
                            "tareas": sorted(ts, key=lambda t: (ESTADOS_TAREA.index(t["estado"]), t["creada"])),
                            "entregas": sorted(es, key=lambda e: e["creada"], reverse=True),
                            "mensajes": ms[-40:], "sin_leer": sum(1 for m in ms if m["de"] == "agente" and m["fecha"] > datos["visto"].get(a["id"], "")),
                            "ultimo": {"titulo": ultimo["titulo"], "fecha": ultimo["creada"]} if ultimo else None,
                            "reporte": reportes.get(a["id"])})
        revisar = sorted([e for e in datos["entregas"] if e["estado"] == "revision"], key=lambda e: e["creada"], reverse=True)
        abiertas = [t for t in datos["tareas"] if t["estado"] != "hecha"]
        return {"agentes": agentes, "para_revisar": revisar, "estados": NOMBRE_ESTADO, "anime": self.estado_vera(),
                "resumen": {"tareas_abiertas": len(abiertas), "trabajando": sum(1 for x in agentes if x["estado"] == "trabajando"),
                            "para_revisar": len(revisar),
                            "aprobadas": sum(1 for e in datos["entregas"] if e["estado"] == "aprobada")}}

    def texto(self, reportes: dict | None = None, agente: str | None = None) -> str:
        e = self.estado(reportes)
        lista = [x for x in e["agentes"] if not agente or x["id"] == agente_de(agente)["id"]]
        r = e["resumen"]
        lineas = [] if agente else [f"MI OFICINA IA: {r['tareas_abiertas']} tareas abiertas, {r['trabajando']} agentes trabajando, "
                                    f"{r['para_revisar']} entregas esperando revisión del usuario, {r['aprobadas']} aprobadas."]
        for a in lista:
            lineas.append(f"\n## {a['emoji']} {a['nombre']} (id={a['id']}) · {a['rol']} · {a['frase']}")
            if agente:
                lineas.append(f"Misión: {a['mision']}")
                lineas.append("Hace: " + "; ".join(a["hace"]))
            for t in a["tareas"]:
                if t["estado"] == "hecha" and not agente:
                    continue
                lineas.append(f"- [{NOMBRE_ESTADO[t['estado']]}] {t['titulo']} (tarea id={t['id']})" +
                              (f": {t['detalle'][:600 if agente else 160]}" if t["detalle"] else ""))
            for en in a["entregas"][: (8 if agente else 2)]:
                lineas.append(f"  · Entrega «{en['titulo']}» ({en['estado']}{': ' + en['comentario'] if en['comentario'] else ''}, id={en['id']})")
            nuevos = [m for m in a["mensajes"] if m["de"] == "tu" and not m["leido"]]
            for m in nuevos:
                lineas.append(f"  ✉ Mensaje del usuario sin responder: «{m['texto'][:400]}»")
            if a["id"] == "vera":
                lineas.append("  " + self.texto_vera().replace("\n", "\n  "))
            if agente and a.get("reporte"):
                lineas.append("Reporte automático:\n" + a["reporte"].get("texto", ""))
        return "\n".join(lineas)


# ---------------------------------------------------------------- reportes automáticos (sin IA)


def _dinero(v: float) -> str:
    return f"S/ {v:,.2f}"


def reporte_pendientes(google, hoy: date, zona) -> dict:
    """Tareas reales de Google Tasks y eventos de hoy y mañana."""
    try:
        tareas = google.tareas_pendientes()
    except PermissionError:
        return {"ok": False, "alerta": "Conecta Google en Orga para ver tus pendientes",
                "texto": "Orga no está conectado a Google: abre Orga y pulsa «Conectar Google».", "items": [], "cifras": []}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "texto": f"No pude leer Google ({type(e).__name__}).", "items": [], "cifras": []}
    vencidas = [t for t in tareas if t.vence and t.vence < hoy]
    de_hoy = [t for t in tareas if t.vence == hoy]
    manana = [t for t in tareas if t.vence == hoy + timedelta(days=1)]
    sin_fecha = [t for t in tareas if not t.vence]
    eventos = []
    for d in (hoy, hoy + timedelta(days=1)):
        try:
            for ev in google.eventos_del_dia(d):
                eventos.append({"dia": "Hoy" if d == hoy else "Mañana", "titulo": ev.titulo,
                                "hora": "Todo el día" if ev.todo_el_dia else ev.inicio.astimezone(zona).strftime("%H:%M")})
        except Exception:  # noqa: BLE001
            pass
    orden = vencidas + de_hoy + manana
    items = [{"titulo": t.titulo, "lista": t.lista, "cuando": ("Vencida " + t.vence.strftime("%d/%m")) if t.vence and t.vence < hoy
              else "Hoy" if t.vence == hoy else "Mañana" if t.vence == hoy + timedelta(days=1) else
              (t.vence.strftime("%d/%m") if t.vence else "Sin fecha"), "urgente": bool(t.vence and t.vence <= hoy)}
             for t in (orden + [t for t in tareas if t not in orden])[:12]]
    alerta = (f"Tienes {len(vencidas)} {'tarea vencida' if len(vencidas) == 1 else 'tareas vencidas'}" if vencidas else
              f"Hoy te tocan {len(de_hoy)} {'tarea' if len(de_hoy) == 1 else 'tareas'}" if de_hoy else None)
    consejo = (f"Empieza por «{orden[0].titulo}»: es lo más urgente." if orden else
               "No tienes nada urgente: buen momento para avanzar algo sin fecha." if tareas else "¡Estás al día!")
    texto = [f"Pendientes: {len(tareas)} en total · {len(vencidas)} vencidas · {len(de_hoy)} para hoy · {len(manana)} para mañana · {len(sin_fecha)} sin fecha.",
             consejo]
    texto += [f"- {i['cuando']}: {i['titulo']} ({i['lista']})" for i in items]
    if eventos:
        texto.append("Eventos: " + "; ".join(f"{e['dia']} {e['hora']} {e['titulo']}" for e in eventos[:8]))
    return {"ok": True, "alerta": alerta, "consejo": consejo, "items": items, "eventos": eventos[:8],
            "cifras": [{"n": len(vencidas), "t": "vencidas", "mal": bool(vencidas)}, {"n": len(de_hoy), "t": "para hoy"},
                       {"n": len(manana), "t": "para mañana"}, {"n": len(tareas), "t": "en total"}],
            "texto": "\n".join(texto)}
