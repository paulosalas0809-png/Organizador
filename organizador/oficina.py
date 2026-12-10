"""«Mi Oficina IA»: 8 agentes con su escritorio, tareas, entregas y mensajes.

El cerebro de los agentes es Claude (el plan del usuario, sin API de pago): Claude entra por el conector
/mcp-oficina/<token>, lee las tareas de cada agente, hace el trabajo y deja la entrega para que el usuario la revise.
Dos agentes además trabajan solos, sin IA: Tomás lee los pendientes reales (Google Tasks / Calendar) y Lucía
calcula cómo van las finanzas (Colegio y FinVital).
"""
from __future__ import annotations

import json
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
    {"id": "vera", "nombre": "Vera", "rol": "Productora de YouTube", "equipo": "YouTube", "emoji": "🎬",
     "color": "#ef4444", "pelo": "#7c2d12", "piel": "#f1c7a3",
     "mision": "Crear videos para YouTube que generen ingresos: elige el nicho, propone ideas con potencial, escribe guiones, "
               "títulos, descripciones con SEO e ideas de miniatura, y arma el calendario de publicación.",
     "hace": ["Ideas de video con potencial de vistas", "Guiones completos (gancho, desarrollo, cierre)", "Títulos, miniatura y SEO",
              "Calendario de publicación y cómo monetizar el canal"],
     "herramientas": ["Claude (guiones e ideas)", "Búsqueda web de tendencias", "Tú grabas o editas (CapCut, Canva)"],
     "inicio": [("Elegir el nicho del canal", "Propón 3 nichos con buen pago por anuncios (RPM) y que se puedan hacer con IA, con pros, contras y un ejemplo de canal para cada uno. Recomienda uno."),
                ("10 ideas de video con títulos", "Para el nicho elegido: 10 ideas con título llamativo, por qué funcionaría y duración sugerida."),
                ("Guion del primer video", "Guion completo de 8 a 10 minutos: gancho de 15 segundos, desarrollo por partes, llamada a la acción, más título, descripción con SEO, etiquetas e idea de miniatura.")]},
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
     "mision": "Avisarte cómo van las finanzas: ingresos, gastos y saldo del mes del colegio, tus gastos personales y "
               "alertas cuando algo se sale de lo normal.",
     "hace": ["Reporte automático del mes (ingresos, gastos, saldo)", "Comparación con el mes anterior", "Categorías donde más se gasta",
              "Alertas y consejos para ahorrar"],
     "herramientas": ["ColegioFinanzas (tu Excel)", "FinVital (tus gastos personales)", "Claude para analizar contigo"],
     "inicio": [("Revisión del mes", "Analiza el reporte del mes y dame 3 acciones concretas para mejorar el saldo.")]},
    {"id": "nico", "nombre": "Nico", "rol": "Cazador de nichos", "equipo": "Monetización", "emoji": "🔎",
     "color": "#8b5cf6", "pelo": "#111827", "piel": "#c68b5e",
     "mision": "Encontrar nichos y oportunidades donde la IA te da ventaja para ganar dinero desde Perú: qué se busca, "
               "quién paga y cuánta competencia hay.",
     "hace": ["Nichos con demanda real", "Competencia y precios", "Pruebas rápidas para validar", "Ranking de oportunidades"],
     "herramientas": ["Claude", "Búsqueda web", "Google Trends"],
     "inicio": [("Top 5 oportunidades con IA en Perú", "Investiga y ordena 5 oportunidades para ganar dinero con IA desde Perú: qué es, cuánto se puede ganar, cuánto cuesta empezar, qué tan difícil es y el primer paso.")]},
    {"id": "sofia", "nombre": "Sofía", "rol": "Servicios freelance con IA", "equipo": "Monetización", "emoji": "🧑‍💻",
     "color": "#ec4899", "pelo": "#78350f", "piel": "#f3d2b3",
     "mision": "Convertir lo que haces con Claude en servicios que se cobran: redacción, páginas web, automatizaciones, "
               "análisis de datos. Define la oferta, el precio y dónde conseguir clientes.",
     "hace": ["Servicios que puedes vender ya", "Precios en soles y dólares", "Dónde encontrar clientes (Workana, Fiverr, LinkedIn)",
              "Mensajes para conseguir el primer cliente"],
     "herramientas": ["Claude", "Búsqueda web", "Plataformas freelance"],
     "inicio": [("Mi primera oferta de servicio", "Diseña 3 servicios que puedo ofrecer con Claude (lo que ya sé hacer: apps, Excel, finanzas), con precio, entregable y un mensaje para ofrecerlo.")]},
    {"id": "diego", "nombre": "Diego", "rol": "Productos digitales", "equipo": "Monetización", "emoji": "📦",
     "color": "#f59e0b", "pelo": "#292524", "piel": "#dba57a",
     "mision": "Crear productos digitales que se venden solos: plantillas, guías, mini-cursos, paquetes de prompts y "
               "mini-apps hechas con Claude.",
     "hace": ["Ideas de productos con demanda", "Contenido del producto listo para vender", "Precio y dónde venderlo (Hotmart, Gumroad)",
              "Página de venta"],
     "herramientas": ["Claude", "Canva", "Hotmart / Gumroad"],
     "inicio": [("3 productos digitales para lanzar", "Propón 3 productos digitales que pueda crear en una semana con Claude (por ejemplo, plantilla de finanzas para colegios), con precio, público y plan de lanzamiento.")]},
    {"id": "ana", "nombre": "Ana", "rol": "Contenido y afiliados", "equipo": "Monetización", "emoji": "📱",
     "color": "#14b8a6", "pelo": "#1c1917", "piel": "#eac09b",
     "mision": "Monetizar con contenido: TikTok, Instagram, blog y newsletter con programas de afiliados y patrocinios, "
               "reutilizando lo que produce Vera.",
     "hace": ["Estrategia de redes", "Programas de afiliados que pagan bien", "Calendario de publicaciones", "Reutilizar videos en clips"],
     "herramientas": ["Claude", "TikTok / Instagram", "Programas de afiliados"],
     "inicio": [("Plan de contenido de 30 días", "Arma un plan de 30 días de TikTok/Reels sobre IA y productividad, con 2 programas de afiliados para monetizarlo.")]},
    {"id": "leo", "nombre": "Leo", "rol": "Automatizaciones para negocios", "equipo": "Monetización", "emoji": "⚙️",
     "color": "#6366f1", "pelo": "#3f3f46", "piel": "#c99068",
     "mision": "Vender sistemas y agentes con IA a negocios locales (colegios, restaurantes, tiendas), como el sistema "
               "de finanzas que ya hiciste para el colegio.",
     "hace": ["Paquetes de automatización para vender", "Precio y propuesta comercial", "Lista de negocios a contactar", "Demo para mostrar"],
     "herramientas": ["Claude", "Tus apps (ColegioFinanzas, Orga)", "WhatsApp / LinkedIn"],
     "inicio": [("Paquete para vender a colegios", "Convierte ColegioFinanzas en un paquete vendible para otros colegios: qué incluye, precio mensual, propuesta y a quién contactar primero.")]},
]
POR_ID = {a["id"]: a for a in AGENTES}

_candado = threading.RLock()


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
        for k, v in (("tareas", []), ("entregas", []), ("mensajes", []), ("pausa", {}), ("visto", {})):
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
            if datos["pausa"].get(a["id"]):
                estado, frase = "pausa", "En pausa"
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
            agentes.append({**{k: a[k] for k in ("id", "nombre", "rol", "equipo", "emoji", "color", "pelo", "piel", "mision", "hace", "herramientas")},
                            "auto": a.get("auto"), "estado": estado, "frase": frase, "pausa": bool(datos["pausa"].get(a["id"])),
                            "tareas": sorted(ts, key=lambda t: (ESTADOS_TAREA.index(t["estado"]), t["creada"])),
                            "entregas": sorted(es, key=lambda e: e["creada"], reverse=True),
                            "mensajes": ms[-40:], "sin_leer": sum(1 for m in ms if m["de"] == "agente" and m["fecha"] > datos["visto"].get(a["id"], "")),
                            "ultimo": {"titulo": ultimo["titulo"], "fecha": ultimo["creada"]} if ultimo else None,
                            "reporte": reportes.get(a["id"])})
        revisar = sorted([e for e in datos["entregas"] if e["estado"] == "revision"], key=lambda e: e["creada"], reverse=True)
        abiertas = [t for t in datos["tareas"] if t["estado"] != "hecha"]
        return {"agentes": agentes, "para_revisar": revisar, "estados": NOMBRE_ESTADO,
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


def reporte_finanzas(colegio_tx: list[dict], personales: list[dict], hoy: date) -> dict:
    mes = hoy.strftime("%Y-%m")
    previo = (hoy.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")

    def suma(tx, m, tipo):
        return sum(float(t.get("monto") or 0) for t in tx if str(t.get("fecha", ""))[:7] == m and t.get("tipo") == tipo)
    reales = [t for t in colegio_tx if not t.get("demo")]
    demo = len(reales) == 0 and len(colegio_tx) > 0
    base = reales or colegio_tx
    ing, gas = suma(base, mes, "ingreso"), suma(base, mes, "gasto")
    ing_p, gas_p = suma(base, previo, "ingreso"), suma(base, previo, "gasto")
    saldo = ing - gas
    cats: dict[str, float] = {}
    for t in base:
        if str(t.get("fecha", ""))[:7] == mes and t.get("tipo") == "gasto":
            cats[t.get("categoria") or "Otros"] = cats.get(t.get("categoria") or "Otros", 0) + float(t.get("monto") or 0)
    top = sorted(cats.items(), key=lambda x: -x[1])[:5]
    anio = str(hoy.year)
    ing_a = sum(float(t.get("monto") or 0) for t in base if str(t.get("fecha", ""))[:4] == anio and t.get("tipo") == "ingreso")
    gas_a = sum(float(t.get("monto") or 0) for t in base if str(t.get("fecha", ""))[:4] == anio and t.get("tipo") == "gasto")
    # gastos personales (FinVital): últimos 30 días con datos
    pers = sorted(personales, key=lambda g: g.get("fecha", ""))
    ult = pers[-1]["fecha"] if pers else None
    p30 = []
    if ult:
        corte = (date.fromisoformat(ult) - timedelta(days=30)).isoformat()
        p30 = [g for g in pers if g["fecha"] > corte]
    pcats: dict[str, float] = {}
    for g in p30:
        pcats[g.get("categoria") or "Otros"] = pcats.get(g.get("categoria") or "Otros", 0) + float(g.get("monto") or 0)
    ptot = sum(pcats.values())
    alertas = []
    if gas > ing and ing > 0:
        alertas.append(f"Este mes el colegio gasta más de lo que entra ({_dinero(gas - ing)} de diferencia).")
    if gas_p and gas > gas_p * 1.2:
        alertas.append(f"Los gastos del colegio van {round(100 * (gas / gas_p - 1))}% arriba del mes pasado.")
    if ing_p and ing < ing_p * 0.7 and hoy.day > 20:
        alertas.append("Los ingresos del mes van bastante por debajo del mes pasado.")
    alerta = alertas[0] if alertas else None
    texto = [f"Colegio · {mes}: ingresos {_dinero(ing)}, gastos {_dinero(gas)}, saldo {_dinero(saldo)}."
             f" Mes anterior: ingresos {_dinero(ing_p)}, gastos {_dinero(gas_p)}.",
             f"Colegio · {anio}: ingresos {_dinero(ing_a)}, gastos {_dinero(gas_a)}, saldo {_dinero(ing_a - gas_a)}."]
    if top:
        texto.append("Más gasto este mes: " + ", ".join(f"{c} {_dinero(v)}" for c, v in top))
    if p30:
        texto.append(f"Personal (FinVital, 30 días hasta {ult}): {_dinero(ptot)}; " +
                     ", ".join(f"{c} {_dinero(v)}" for c, v in sorted(pcats.items(), key=lambda x: -x[1])[:4]))
    texto += alertas
    if demo:
        texto.append("Ojo: el colegio todavía tiene datos de ejemplo.")
    return {"ok": True, "alerta": alerta, "alertas": alertas, "demo": demo,
            "cifras": [{"n": _dinero(ing), "t": "ingresos del mes"}, {"n": _dinero(gas), "t": "gastos del mes"},
                       {"n": _dinero(saldo), "t": "saldo del mes", "mal": saldo < 0}, {"n": _dinero(ing_a - gas_a), "t": f"saldo {anio}", "mal": ing_a - gas_a < 0}],
            "top": [{"c": c, "v": round(v, 2), "pct": round(100 * v / gas) if gas else 0} for c, v in top],
            "personal": {"total": round(ptot, 2), "hasta": ult,
                         "top": [{"c": c, "v": round(v, 2)} for c, v in sorted(pcats.items(), key=lambda x: -x[1])[:5]]},
            "texto": "\n".join(texto)}
