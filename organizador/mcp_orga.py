"""Conector de Orga para Claude (servidor MCP por HTTP).

Permite agregar Orga como «conector personalizado» en claude.ai: lo que le pidas a Claude
(ver tu agenda, crear tareas, armar tu horario…) se hace en tu Google Calendar y Google Tasks,
igual que con el agente de Orga. El que piensa es Claude, así que no gasta la cuota de Gemini.

Dirección:  https://<tu-app>/mcp/<clave>
La clave sale de la variable ORGA_MCP_TOKEN (o se genera y guarda en la carpeta de datos).
Implementa el transporte «Streamable HTTP» de MCP respondiendo siempre en JSON (sin SSE).
"""

from __future__ import annotations

import hmac
import json
import os
import secrets
import traceback
from datetime import date, datetime, timedelta

from flask import Blueprint, Response, jsonify, request

bp = Blueprint("mcp_orga", __name__)

VERSIONES = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
INSTRUCCIONES = (
    "Orga es el organizador personal del usuario (Perú, zona America/Lima), conectado a su Google Calendar "
    "y Google Tasks. Antes de planificar, mira la agenda y las tareas con las herramientas. Usa fechas "
    "AAAA-MM-DD y horas HH:MM de 24 h en hora de Lima. No superpongas bloques con eventos existentes. "
    "Pide confirmación antes de borrar o de hacer más de 5 cambios a la vez. Responde en español. "
    "También tiene «Mi ciudad»: hábitos, misiones, XP y monedas (ver_mi_ciudad). Si el usuario pide algo de Orga "
    "y no tienes una herramienta para eso, llama a orga_ayuda y luego usa orga_accion."
)
TIPOS_BLOQUE = ["tarea", "evento", "descanso", "enfoque", "rutina"]


def _w():
    """La app principal (importación diferida para evitar ciclos)."""
    from . import web
    return web


def clave(variable: str = "ORGA_MCP_TOKEN", archivo_nombre: str = "mcp_token") -> str:
    if os.getenv(variable, "").strip():
        return os.environ[variable].strip()
    w = _w()
    archivo = w.cfg.carpeta_datos / archivo_nombre
    if not archivo.exists():
        archivo.write_text(secrets.token_urlsafe(24))
    return archivo.read_text().strip()


def clave_oficina() -> str:
    """Enlace secreto del conector de «Mi Oficina IA»."""
    return clave("OFICINA_MCP_TOKEN", "mcp_oficina_token")


def clave_ciudad() -> str:
    """Enlace secreto del conector propio de «Mi Ciudad» (distinto del de Orga)."""
    return clave("CIUDAD_MCP_TOKEN", "mcp_ciudad_token")


# ---------------------------------------------------------------- utilidades de las herramientas


class ErrorUsuario(Exception):
    """Error que se le explica a Claude tal cual."""


def _fecha(texto: str, campo: str = "fecha") -> date:
    try:
        return date.fromisoformat(str(texto).strip())
    except ValueError as e:
        raise ErrorUsuario(f"«{campo}» debe tener el formato AAAA-MM-DD (recibí {texto!r}).") from e


def _hora(texto: str, campo: str):
    try:
        return datetime.strptime(str(texto).strip(), "%H:%M").time()
    except ValueError as e:
        raise ErrorUsuario(f"«{campo}» debe tener el formato HH:MM de 24 h (recibí {texto!r}).") from e


def _id_tarea(t) -> str:
    return f"{t.lista_id}:{t.id}"


def _buscar_tarea(g, id_tarea: str):
    lista_id, _, tarea_id = str(id_tarea).partition(":")
    for t in g.tareas_pendientes():
        if t.id == tarea_id and (not lista_id or t.lista_id == lista_id):
            return t
    raise ErrorUsuario(f"No encontré una tarea pendiente con id {id_tarea!r}. Usa ver_tareas para ver los ids.")


def _lista(g, ref: str) -> dict:
    """Un proyecto (lista de Google Tasks) por su id o por su nombre."""
    ref = str(ref or "").strip()
    listas = g.listas()
    for l in listas:
        if l["id"] == ref:
            return l
    coinciden = [l for l in listas if l["nombre"].strip().lower() == ref.lower()]
    if len(coinciden) == 1:
        return coinciden[0]
    raise ErrorUsuario(f"No encontré el proyecto {ref!r}. Proyectos: " + ", ".join(f"«{l['nombre']}» (id={l['id']})" for l in listas))


def _texto_tarea(t, hoy: date) -> str:
    if t.vence is None:
        estado = "sin fecha"
    elif t.vence < hoy:
        estado = f"VENCIDA ({t.vence.isoformat()})"
    elif t.vence == hoy:
        estado = "vence HOY"
    else:
        estado = f"vence {t.vence.isoformat()}"
    return f"- {t.titulo} [{estado}] (proyecto «{t.lista}», id={_id_tarea(t)})" + (f" — {t.notas[:150]}" if t.notas else "")


# ---------------------------------------------------------------- herramientas


def ver_resumen(_: dict) -> str:
    w = _w()
    from .agente import contexto_general
    g, ahora = w.google(), w.ahora()
    tareas = w.ordenar(g.tareas_pendientes())
    texto = contexto_general(g, w.cfg, ahora, tareas, w.metas.listar(), g.tareas_completadas_hoy(ahora.date()))
    ids = "\n".join(f"{i}. id={_id_tarea(t)}" for i, t in enumerate(tareas, start=1))
    return texto + ("\n\nIDS DE LAS TAREAS (úsalos en completar_tarea / reprogramar_tarea):\n" + ids if ids else "")


def ver_agenda(a: dict) -> str:
    w = _w()
    hoy = w.ahora().date()
    desde = _fecha(a["fecha"]) if a.get("fecha") else hoy
    dias = max(1, min(14, int(a.get("dias") or 1)))
    g = w.google()
    pendientes = g.tareas_pendientes()
    salida = []
    for d, eventos in g.eventos_rango(desde, dias).items():
        cumplidos = w.agenda_cumplida(d)
        salida.append(f"## {d.isoformat()} ({w.DIAS[d.weekday()]})")
        for e in eventos:
            if e.todo_el_dia:
                cuando = "todo el día"
            else:
                cuando = f"{e.inicio:%H:%M}-{e.fin:%H:%M}"
            origen = "bloque de Orga" if e.creado_por_organizador else f"calendario «{e.calendario}»"
            salida.append(f"- {cuando} {e.titulo} ({origen}, id={e.id})" + (" ✔ cumplido" if e.id in cumplidos else ""))
        if not eventos:
            salida.append("- (sin eventos)")
        vencen = [t for t in pendientes if t.vence == d]
        if vencen:
            salida.append("Tareas que vencen este día:")
            salida += [_texto_tarea(t, hoy) for t in vencen]
        plan = w.archivo_plan(d)
        if plan.exists():
            p = json.loads(plan.read_text())
            salida.append(f"(Hay un horario de Orga guardado para este día; {'ya está' if p.get('agendado') else 'no está'} en el calendario.)")
    return "\n".join(salida)


def ver_tareas(a: dict) -> str:
    w = _w()
    hoy = w.ahora().date()
    g = w.google()
    tareas = w.ordenar(g.tareas_pendientes())
    if a.get("proyecto"):
        l = _lista(g, a["proyecto"])
        tareas = [t for t in tareas if t.lista_id == l["id"]]
    texto = "TAREAS PENDIENTES:\n" + ("\n".join(_texto_tarea(t, hoy) for t in tareas) or "(ninguna)")
    if a.get("incluir_completadas"):
        hechas = g.tareas_completadas(14)
        texto += "\n\nCOMPLETADAS EN LOS ÚLTIMOS 14 DÍAS (se pueden reabrir):\n" + (
            "\n".join(f"- {t.titulo} (proyecto «{t.lista}», id={_id_tarea(t)})" for t in hechas) or "(ninguna)")
    else:
        texto += "\n\nCOMPLETADAS HOY: " + (", ".join(g.tareas_completadas_hoy(hoy)) or "ninguna")
    return texto


def ver_proyectos(_: dict) -> str:
    w = _w()
    g = w.google()
    pendientes = g.tareas_pendientes()
    return "PROYECTOS (listas de Google Tasks):\n" + "\n".join(
        f"- {l['nombre']} (id={l['id']}): {sum(1 for t in pendientes if t.lista_id == l['id'])} tareas pendientes" for l in g.listas())


def crear_proyecto(a: dict) -> str:
    nombre = str(a.get("nombre", "")).strip()[:100]
    if not nombre:
        raise ErrorUsuario("Falta el nombre del proyecto.")
    l = _w().google().crear_lista(nombre)
    return f"Proyecto creado: «{l['nombre']}» (id={l['id']})."


def renombrar_proyecto(a: dict) -> str:
    nombre = str(a.get("nombre_nuevo", "")).strip()[:100]
    if not nombre:
        raise ErrorUsuario("Falta el nombre nuevo.")
    g = _w().google()
    l = _lista(g, a.get("proyecto", ""))
    g.renombrar_lista(l["id"], nombre)
    return f"Proyecto renombrado: «{l['nombre']}» → «{nombre}»."


def borrar_proyecto(a: dict) -> str:
    g = _w().google()
    l = _lista(g, a.get("proyecto", ""))
    n = sum(1 for t in g.tareas_pendientes() if t.lista_id == l["id"])
    if not a.get("confirmado"):
        raise ErrorUsuario(f"Borrar «{l['nombre']}» elimina también sus {n} tareas pendientes. Pide confirmación al usuario y repite con confirmado=true.")
    if len(g.listas()) <= 1:
        raise ErrorUsuario("Es tu único proyecto: Google Tasks no permite borrarlo. Puedes renombrarlo.")
    g.borrar_lista(l["id"])
    return f"Proyecto «{l['nombre']}» borrado (con {n} tareas pendientes)."


def editar_tarea(a: dict) -> str:
    w = _w()
    g = w.google()
    t = _buscar_tarea(g, a.get("id", ""))
    cambios = []
    titulo = str(a["titulo"]).strip()[:200] if a.get("titulo") is not None else None
    if titulo is not None and not titulo:
        raise ErrorUsuario("El título no puede quedar vacío.")
    notas = str(a["notas"])[:1000] if a.get("notas") is not None else None
    if titulo is not None or notas is not None:
        g.editar_tarea(t.lista_id, t.id, titulo=titulo, notas=notas)
        cambios += ([f"título «{t.titulo}» → «{titulo}»"] if titulo is not None else []) + (["notas actualizadas"] if notas is not None else [])
    if "fecha" in a:
        nueva = _fecha(a["fecha"]) if a.get("fecha") else None
        g.cambiar_fecha_tarea(t.lista_id, t.id, nueva)
        cambios.append(f"fecha → {nueva.isoformat()}" if nueva else "sin fecha")
    if a.get("proyecto"):
        destino = _lista(g, a["proyecto"])
        if destino["id"] != t.lista_id:
            g.mover_tarea(t.lista_id, t.id, destino["id"])
            cambios.append(f"movida al proyecto «{destino['nombre']}» (su id cambió; usa ver_tareas)")
    if not cambios:
        raise ErrorUsuario("No indicaste qué cambiar (titulo, notas, fecha o proyecto).")
    return f"Tarea «{titulo or t.titulo}» actualizada: " + "; ".join(cambios) + "."


def borrar_tarea(a: dict) -> str:
    g = _w().google()
    t = _buscar_tarea(g, a.get("id", ""))
    g.borrar_tarea(t.lista_id, t.id)
    return f"Tarea borrada: «{t.titulo}»."


def reabrir_tarea(a: dict) -> str:
    g = _w().google()
    lista_id, _, tarea_id = str(a.get("id", "")).partition(":")
    t = next((x for x in g.tareas_completadas(30) if x.id == tarea_id and x.lista_id == lista_id), None)
    if t is None:
        raise ErrorUsuario("No encontré esa tarea completada. Usa ver_tareas con incluir_completadas=true.")
    g.reabrir_tarea(t.lista_id, t.id)
    return f"Tarea reabierta: «{t.titulo}» vuelve a estar pendiente."


def crear_tarea(a: dict) -> str:
    w = _w()
    titulo = str(a.get("titulo", "")).strip()[:200]
    if not titulo:
        raise ErrorUsuario("Falta el título de la tarea.")
    vence = _fecha(a["fecha"]) if a.get("fecha") else None
    g = w.google()
    lista = _lista(g, a["proyecto"]) if a.get("proyecto") else None
    g.crear_tarea(titulo, vence=vence, notas=str(a.get("notas", ""))[:1000], lista_id=lista["id"] if lista else None)
    return (f"Tarea creada: «{titulo}»" + (f" para el {vence.isoformat()}" if vence else " (sin fecha)")
            + (f" en el proyecto «{lista['nombre']}»" if lista else "") + ".")


def completar_tarea(a: dict) -> str:
    w = _w()
    g = w.google()
    t = _buscar_tarea(g, a.get("id", ""))
    g.completar_tarea_id(t.lista_id, t.id)
    premio = w.juego.actividad("tarea", f"{t.lista_id}:{t.id}", w.ahora().date(), t.titulo)
    return f"Tarea completada: «{t.titulo}»." + _premio_txt(premio)


def reprogramar_tarea(a: dict) -> str:
    w = _w()
    g = w.google()
    t = _buscar_tarea(g, a.get("id", ""))
    nueva = _fecha(a["fecha"]) if a.get("fecha") else None
    g.cambiar_fecha_tarea(t.lista_id, t.id, nueva)
    return f"«{t.titulo}» ahora " + (f"vence el {nueva.isoformat()}." if nueva else "no tiene fecha.")


def crear_evento(a: dict) -> str:
    w = _w()
    d = _fecha(a.get("fecha", ""))
    ini = datetime.combine(d, _hora(a.get("hora_inicio", ""), "hora_inicio"), w.cfg.zona)
    fin = datetime.combine(d, _hora(a.get("hora_fin", ""), "hora_fin"), w.cfg.zona)
    if fin <= ini:
        raise ErrorUsuario("La hora de fin debe ser después de la de inicio.")
    titulo = str(a.get("titulo", "")).strip()[:150]
    if not titulo:
        raise ErrorUsuario("Falta el título del evento.")
    evento_id = w.google().crear_bloque(titulo, ini, fin, str(a.get("nota", ""))[:1000])
    return f"Evento creado: «{titulo}» el {d.isoformat()} de {ini:%H:%M} a {fin:%H:%M} (id={evento_id})."


def borrar_evento(a: dict) -> str:
    g = _w().google()
    evento_id = str(a.get("id", ""))
    if not g.es_bloque_organizador(evento_id) and not a.get("confirmado"):
        raise ErrorUsuario("Ese evento no lo creó Orga (es de uno de tus calendarios). Pide confirmación al usuario y repite con confirmado=true.")
    try:
        titulo = g.borrar_evento(evento_id)
    except LookupError:
        raise ErrorUsuario("No encontré ese evento. Usa ver_agenda para ver los ids.") from None
    return f"Evento borrado: «{titulo}»."


def editar_evento(a: dict) -> str:
    w = _w()
    g = w.google()
    evento_id = str(a.get("id", ""))
    try:
        _, actual = g._ubicar_evento(evento_id)
    except LookupError:
        raise ErrorUsuario("No encontré ese evento. Usa ver_agenda para ver los ids.") from None
    if "dateTime" in actual["start"]:
        dia_actual = datetime.fromisoformat(actual["start"]["dateTime"]).astimezone(w.cfg.zona).date()
    else:
        dia_actual = date.fromisoformat(actual["start"]["date"])
    d = _fecha(a["fecha"]) if a.get("fecha") else dia_actual
    ini = datetime.combine(d, _hora(a["hora_inicio"], "hora_inicio"), w.cfg.zona) if a.get("hora_inicio") else None
    fin = datetime.combine(d, _hora(a["hora_fin"], "hora_fin"), w.cfg.zona) if a.get("hora_fin") else None
    if a.get("fecha") and ini is None:
        if "dateTime" not in actual["start"]:
            raise ErrorUsuario("Es un evento de todo el día: indica también hora_inicio y hora_fin para moverlo.")
        ini = datetime.combine(d, datetime.fromisoformat(actual["start"]["dateTime"]).astimezone(w.cfg.zona).time(), w.cfg.zona)
    titulo = str(a["titulo"]).strip()[:150] if a.get("titulo") else None
    nota = str(a["nota"])[:1000] if a.get("nota") is not None else None
    if titulo is None and nota is None and ini is None and fin is None:
        raise ErrorUsuario("No indicaste qué cambiar (titulo, fecha, hora_inicio, hora_fin o nota).")
    try:
        e = g.editar_evento(evento_id, titulo=titulo, inicio=ini, fin=fin, descripcion=nota)
    except ValueError as err:
        raise ErrorUsuario(str(err)) from None
    s, f = e["start"], e["end"]
    cuando = (f"{datetime.fromisoformat(s['dateTime']).astimezone(w.cfg.zona):%Y-%m-%d %H:%M}-{datetime.fromisoformat(f['dateTime']).astimezone(w.cfg.zona):%H:%M}"
              if "dateTime" in s else f"{s['date']} (todo el día)")
    return f"Evento actualizado: «{e.get('summary', '')}» {cuando}."


def ver_huecos_libres(a: dict) -> str:
    import dataclasses

    from .google_api import huecos_libres
    w = _w()
    ahora = w.ahora()
    d = _fecha(a["fecha"]) if a.get("fecha") else ahora.date()
    ventana = dataclasses.replace(
        w.cfg,
        hora_inicio=_hora(a["desde"], "desde") if a.get("desde") else w.cfg.hora_inicio,
        hora_fin=_hora(a["hasta"], "hasta") if a.get("hasta") else w.cfg.hora_fin,
    )
    huecos = huecos_libres(w.google().eventos_del_dia(d), d, ventana, desde=ahora if d == ahora.date() else None)
    if not huecos:
        return f"No hay tiempo libre el {d.isoformat()} entre {ventana.hora_inicio:%H:%M} y {ventana.hora_fin:%H:%M}."
    total = int(sum((b - x).total_seconds() for x, b in huecos) // 60)
    return f"Huecos libres el {d.isoformat()} ({total} min en total): " + ", ".join(f"{x:%H:%M}-{b:%H:%M}" for x, b in huecos)


def guardar_horario(a: dict) -> str:
    """Guarda un horario hecho por Claude para que aparezca en la sección «Tu horario» de Orga."""
    w = _w()
    hoy = w.ahora().date()
    d = _fecha(a["fecha"]) if a.get("fecha") else hoy
    if d not in (hoy, hoy + timedelta(days=1)):
        raise ErrorUsuario("Orga muestra horarios solo de hoy y de mañana. Para otros días usa crear_evento.")
    bloques = []
    for b in a.get("bloques") or []:
        ini, fin = _hora(b.get("inicio", ""), "inicio"), _hora(b.get("fin", ""), "fin")
        if fin <= ini:
            raise ErrorUsuario(f"El bloque «{b.get('titulo', '')}» termina antes de empezar.")
        tipo = b.get("tipo") if b.get("tipo") in TIPOS_BLOQUE else "tarea"
        bloques.append({"inicio": ini.strftime("%H:%M"), "fin": fin.strftime("%H:%M"), "titulo": str(b.get("titulo", "")).strip()[:120] or "Bloque",
                        "tipo": tipo, "tarea_numero": None, "nota": str(b.get("nota", ""))[:300]})
    if not bloques:
        raise ErrorUsuario("El horario necesita al menos un bloque.")
    bloques.sort(key=lambda b: b["inicio"])
    plan = {
        "resumen": str(a.get("resumen", "")).strip()[:600] or "Horario armado con Claude.",
        "prioridades": [str(p)[:150] for p in (a.get("prioridades") or [])][:5],
        "bloques": bloques,
        "consejo": str(a.get("consejo", "")).strip()[:400],
        "otro_dia": [str(p)[:150] for p in (a.get("para_otro_dia") or [])][:15],
        "generado": w.ahora().strftime("%H:%M"),
        "agendado": False,
        "dia": d.isoformat(),
        "ventana": {"desde": bloques[0]["inicio"], "hasta": bloques[-1]["fin"],
                    "libre": sum((datetime.strptime(b["fin"], "%H:%M") - datetime.strptime(b["inicio"], "%H:%M")).seconds // 60 for b in bloques)},
        "origen": "claude",
    }
    w.archivo_plan(d).write_text(json.dumps(plan, ensure_ascii=False))
    texto = f"Horario guardado en Orga para el {d.isoformat()} ({len(bloques)} bloques)."
    from .google_api import leer_permisos
    if a.get("poner_en_calendario") and not leer_permisos(w.cfg)["calendar"]:
        return texto + (" No lo puse en Google Calendar porque el usuario desactivó los cambios en Calendar en Orga "
                        "(botón del candado). Explícaselo.")
    if a.get("poner_en_calendario"):
        g = w.google()
        g.borrar_bloques_del_organizador(d)
        creados = 0
        for b in bloques:
            if b["tipo"] not in w.TIPOS_AGENDABLES:
                continue
            ini = datetime.combine(d, datetime.strptime(b["inicio"], "%H:%M").time(), w.cfg.zona)
            fin = datetime.combine(d, datetime.strptime(b["fin"], "%H:%M").time(), w.cfg.zona)
            g.crear_bloque(f"{w.ICONOS.get(b['tipo'], '')} {b['titulo']}".strip(), ini, fin, b["nota"])
            creados += 1
        plan["agendado"] = True
        w.archivo_plan(d).write_text(json.dumps(plan, ensure_ascii=False))
        texto += f" También creé {creados} bloques en Google Calendar (reemplazando los bloques anteriores de Orga de ese día)."
    return texto


def marcar_cumplido(a: dict) -> str:
    w = _w()
    hoy = w.ahora().date()
    evento_id = str(a.get("id", "")).strip()[:300]
    if not evento_id:
        raise ErrorUsuario("Falta el id del evento (sale en ver_agenda).")
    cumplidos = w.agenda_cumplida(hoy)
    if a.get("hecho", True):
        cumplidos.add(evento_id)
    else:
        cumplidos.discard(evento_id)
    w.archivo_agenda(hoy).write_text(json.dumps(sorted(cumplidos)))
    if a.get("hecho", True):
        return "Marcado como cumplido en la agenda de hoy." + _premio_txt(w.juego.actividad("evento", evento_id, hoy))
    return "Desmarcado."


def ver_metas(_: dict) -> str:
    metas = _w().metas.listar()
    return "METAS:\n" + ("\n".join(f"- {m['texto']} (id={m['id']})" + (f" — por qué: {m['porque']}" if m.get("porque") else "") for m in metas)
                         or "(todavía no hay metas)")


def agregar_meta(a: dict) -> str:
    texto = str(a.get("meta", "")).strip()
    if not texto:
        raise ErrorUsuario("Falta el texto de la meta.")
    m = _w().metas.agregar(texto, str(a.get("porque", "")))
    return f"Meta guardada: «{m['texto']}» (id={m['id']})."


def quitar_meta(a: dict) -> str:
    if _w().metas.quitar(str(a.get("id", ""))):
        return "Meta quitada."
    raise ErrorUsuario("No encontré esa meta. Usa ver_metas para ver los ids.")


# ---------------------------------------------------------------- plan de estudio


def _plan():
    from .estudio import PlanEstudio
    return PlanEstudio(_w().cfg.carpeta_datos)


def _evento_de_bloque(w, g, b: dict, materias: dict) -> tuple[str, datetime, datetime, str]:
    d = date.fromisoformat(b["fecha"])
    ini = datetime.combine(d, datetime.strptime(b["inicio"], "%H:%M").time(), w.cfg.zona)
    fin = datetime.combine(d, datetime.strptime(b["fin"], "%H:%M").time(), w.cfg.zona)
    m = materias.get(b.get("materia_id"))
    titulo = f"📚 {m['corto']} · {b['titulo']}" if m else f"📚 {b['titulo']}"
    return titulo, ini, fin, f"Prioridad {b['prioridad']} · Plan de estudio de Orga"


def ver_plan_estudio(a: dict) -> str:
    w = _w()
    hoy = w.ahora().date()
    desde = _fecha(a["desde"], "desde").isoformat() if a.get("desde") else None
    return _plan().texto(hoy, desde=desde, dias_semana=w.DIAS)


def guardar_materia(a: dict) -> str:
    from .estudio import ErrorEstudio
    try:
        m, nueva = _plan().guardar_materia(a)
    except ErrorEstudio as e:
        raise ErrorUsuario(str(e)) from None
    extra = (f", examen {m['examen']}" if m["examen"] else "") + (f", meta {m['horas_objetivo']:g} h" if m["horas_objetivo"] else "")
    if m.get("tipo") == "curso":
        extra += ", curso (pestaña «Estudio de cursos»)" + (f", nivel {m['nivel']}" if m.get("nivel") else "") \
            + (f", meta {m['meta_semanal']:g} h/semana" if m.get("meta_semanal") else "")
    return f"Materia {'creada' if nueva else 'actualizada'}: «{m['nombre']}» («{m['corto']}», prioridad {m['prioridad']}{extra}, id={m['id']})."


def registrar_sesion_curso(a: dict) -> str:
    from .estudio import ErrorEstudio
    w = _w()
    try:
        b = _plan().registrar_sesion(a.get("materia", ""), a.get("minutos"), w.ahora(), a.get("titulo", ""))
    except ErrorEstudio as e:
        raise ErrorUsuario(str(e)) from None
    premio = w.juego.actividad("estudio", b["id"], w.ahora().date(), b.get("titulo", ""), w.PlanEstudio.minutos(b))
    return f"Sesión registrada como hecha: {b['fecha']} {b['inicio']}-{b['fin']} «{b['titulo']}» (id={b['id']})." + _premio_txt(premio)


def quitar_materia(a: dict) -> str:
    from .estudio import ErrorEstudio
    try:
        m, quitados = _plan().quitar_materia(a.get("materia", ""), bool(a.get("borrar_bloques")))
    except ErrorEstudio as e:
        raise ErrorUsuario(str(e)) from None
    return f"Materia «{m['nombre']}» quitada." + (f" También borré sus {len(quitados)} bloques." if quitados else "") + _quitar_de_calendario(quitados)


def _quitar_de_calendario(bloques: list[dict]) -> str:
    con_evento = [b for b in bloques if b.get("evento_id")]
    if not con_evento:
        return ""
    from googleapiclient.errors import HttpError

    from .google_api import EscrituraDesactivada
    w = _w()
    try:
        g = w.google()
        for b in con_evento:
            try:
                g.borrar_evento_organizador(b["evento_id"])
            except HttpError as e:
                if e.status_code not in (404, 410):
                    raise
        return f" Quité {len(con_evento)} de tu Google Calendar."
    except (EscrituraDesactivada, PermissionError, HttpError):
        return f" Ojo: {len(con_evento)} seguían en Google Calendar y no pude quitarlos (cambios en Calendar desactivados o Google desconectado)."


def crear_bloques_estudio(a: dict) -> str:
    from .estudio import ErrorEstudio
    from .google_api import EscrituraDesactivada, leer_permisos
    w = _w()
    plan = _plan()
    try:
        nuevos, reemplazados, cruces = plan.agregar_bloques(a.get("bloques") or [], a.get("notas_dia") or [], bool(a.get("reemplazar_dias")))
    except ErrorEstudio as e:
        raise ErrorUsuario(str(e)) from None
    estudio_ = [b for b in nuevos if b["tipo"] == "estudio"]
    total = sum(plan.minutos(b) for b in estudio_)
    duracion = f"{total // 60} h {total % 60:02d}" if total % 60 else f"{total // 60} h"
    texto = f"Guardé {len(nuevos)} bloques en la sección Estudio de Orga ({len(estudio_)} de estudio, {duracion} en total)."
    if reemplazados:
        texto += f" Reemplacé {len(reemplazados)} bloques que había en esos días." + _quitar_de_calendario(reemplazados)
    if cruces:
        texto += " OJO, se cruzan: " + "; ".join(cruces) + "."
    if a.get("poner_en_calendario") and estudio_:
        if not leer_permisos(w.cfg)["calendar"]:
            texto += " No los puse en Google Calendar porque el usuario desactivó los cambios en Calendar (candado de Orga). Explícaselo."
        else:
            from googleapiclient.errors import HttpError
            materias = {m["id"]: m for m in plan.cargar()["materias"]}
            puestos = 0
            try:
                g = w.google()
                for b in estudio_:
                    plan.poner_evento(b["id"], g.crear_bloque(*_evento_de_bloque(w, g, b, materias)))
                    puestos += 1
                texto += f" También puse {puestos} en Google Calendar."
            except (EscrituraDesactivada, PermissionError, HttpError):
                texto += (f" Puse {puestos} de {len(estudio_)} en Google Calendar: Orga perdió la conexión con Google o Calendar no respondió. "
                          "El plan sí quedó guardado en Orga; pide al usuario abrir Orga y pulsar «Conectar Google».")
    return texto


def editar_bloque_estudio(a: dict) -> str:
    from googleapiclient.errors import HttpError

    from .estudio import ErrorEstudio
    from .google_api import EscrituraDesactivada
    w = _w()
    plan = _plan()
    try:
        antes, b = plan.editar_bloque(a.get("id", ""), {k: v for k, v in a.items() if k != "id"})
    except ErrorEstudio as e:
        raise ErrorUsuario(str(e)) from None
    texto = f"Bloque actualizado: {b['fecha']} {b['inicio']}-{b['fin']} «{b['titulo']}» (prioridad {b['prioridad']}" + (", hecho" if b["hecho"] else "") + ")."
    if b.get("hecho") and not antes.get("hecho") and b.get("tipo", "estudio") == "estudio":
        texto += _premio_txt(w.juego.actividad("estudio", b["id"], w.ahora().date(), b.get("titulo", ""), plan.minutos(b)))
    cambio_evento = any(antes[k] != b[k] for k in ("fecha", "inicio", "fin", "titulo", "materia_id", "prioridad"))
    if b.get("evento_id") and cambio_evento:
        try:
            g = w.google()
            titulo, ini, fin, nota = _evento_de_bloque(w, g, b, {m["id"]: m for m in plan.cargar()["materias"]})
            g.editar_evento(b["evento_id"], titulo=titulo, inicio=ini, fin=fin, descripcion=nota)
            texto += " También lo actualicé en Google Calendar."
        except (EscrituraDesactivada, PermissionError, HttpError, LookupError):
            texto += " Ojo: no pude actualizarlo en Google Calendar (cambios desactivados o el evento ya no existe)."
    return texto


def borrar_bloques_estudio(a: dict) -> str:
    from .estudio import ErrorEstudio
    if a.get("todo") and not a.get("confirmado"):
        raise ErrorUsuario("Vas a borrar TODO el plan de estudio. Pide confirmación al usuario y repite con confirmado=true.")
    try:
        quitados = _plan().borrar_bloques(ids=a.get("ids"), fecha=a.get("fecha"), materia=a.get("materia"), todo=bool(a.get("todo")))
    except ErrorEstudio as e:
        raise ErrorUsuario(str(e)) from None
    return f"Borré {len(quitados)} bloques del plan de estudio." + _quitar_de_calendario(quitados)


# ---------------------------------------------------------------- Mi ciudad (hábitos, misiones y juego)


def _premio_txt(res: dict | None) -> str:
    if not res or not (res.get("xp") or res.get("monedas") or res.get("logros")):
        return ""
    partes = []
    if res.get("xp"):
        partes.append(f"{res['xp']:+d} XP")
    if res.get("monedas"):
        partes.append(f"{res['monedas']:+d} monedas")
    texto = (" En «Mi Ciudad»: " + ", ".join(partes) + ".") if partes else ""
    if res.get("nivel_nuevo"):
        texto += f" ¡Subió a nivel {res['nivel_nuevo']}!"
    if res.get("edificio"):
        texto += f" El edificio {res['edificio']['nombre']} subió a nivel {res['edificio']['nivel']}."
    for lg in res.get("logros") or []:
        texto += f" Logro desbloqueado: {lg['nombre']} (+{lg['monedas']} monedas)."
    return texto


def _juego_llamar(fn):
    from .juego import ErrorJuego
    try:
        return fn()
    except ErrorJuego as e:
        raise ErrorUsuario(str(e)) from None
    except ValueError:
        raise ErrorUsuario("Dato no válido: revisa el formato de la fecha (AAAA-MM-DD).") from None


def ver_mi_ciudad(_: dict) -> str:
    w = _w()
    return w.juego.texto(w.ahora())


def crear_habito(a: dict) -> str:
    w = _w()
    h, _ = _juego_llamar(lambda: w.juego.guardar_habito({k: a.get(k) for k in ("nombre", "categoria", "dificultad", "frecuencia", "cuando", "minimo",
                                                                                "meta", "unidad", "tipo")},
                                                         w.ahora().date()))
    from .juego import CATEGORIAS, NOMBRE_DIF, texto_frecuencia
    return (f"Hábito creado: «{h['nombre']}» ({CATEGORIAS[h['categoria']]['corto']}, {NOMBRE_DIF[h['dificultad']]}, "
            f"{texto_frecuencia(h['frecuencia'])}" + (f", cuándo: {h['cuando']}" if h["cuando"] else "")
            + (f", mínimo: {h['minimo']}" if h["minimo"] else "") + f", id={h['id']}).")


def editar_habito(a: dict) -> str:
    w = _w()
    datos = {k: a.get(k) for k in ("categoria", "dificultad", "frecuencia", "cuando", "minimo", "archivado", "nombre_nuevo", "meta", "unidad", "tipo")}
    h, _ = _juego_llamar(lambda: w.juego.guardar_habito({"id": w.juego.habito(w.juego.cargar(), a.get("habito", ""))["id"], **datos},
                                                         w.ahora().date()))
    return f"Hábito actualizado: «{h['nombre']}»" + (" (archivado)" if h.get("archivado") else "") + f" (id={h['id']})."


def borrar_habito(a: dict) -> str:
    if not a.get("confirmado"):
        raise ErrorUsuario("Borrar un hábito elimina también su historial. Pregunta al usuario (o sugiere archivarlo con editar_habito) "
                           "y repite con confirmado=true.")
    w = _w()
    h = _juego_llamar(lambda: w.juego.borrar_habito(a.get("habito", "")))
    return f"Hábito borrado: «{h['nombre']}». Los XP ya ganados se mantienen."


def marcar_habito(a: dict) -> str:
    w = _w()
    res = _juego_llamar(lambda: w.juego.marcar_habito(a.get("habito", ""), w.ahora().date(), a.get("dia"),
                                                      "minimo" if a.get("minimo") else "completo", bool(a.get("deshacer"))))
    return res.get("mensaje", "Listo.") + _premio_txt(res if not a.get("deshacer") else None)


def crear_mision(a: dict) -> str:
    w = _w()
    m = _juego_llamar(lambda: w.juego.crear_mision(a, w.ahora().date()))
    return f"Misión creada: «{m['titulo']}» (id={m['id']})" + (f" para el {m['fecha']}" if m["fecha"] else "") + "."


def completar_mision(a: dict) -> str:
    w = _w()
    res = _juego_llamar(lambda: w.juego.completar_mision(a.get("id", ""), w.ahora().date()))
    return res["mensaje"] + _premio_txt(res)


def borrar_mision(a: dict) -> str:
    w = _w()
    m = _juego_llamar(lambda: w.juego.borrar_mision(a.get("id", "")))
    return f"Misión borrada: «{m['titulo']}»."


def crear_recompensa(a: dict) -> str:
    w = _w()
    r = _juego_llamar(lambda: w.juego.guardar_recompensa(a.get("nombre"), a.get("costo")))
    return f"Recompensa en la tienda: «{r['nombre']}» por {r['costo']} monedas."


def ver_logros(_: dict) -> str:
    w = _w()
    e = w.juego.estado(w.ahora())
    lineas = [f"Mejor racha: {e['mejor_racha']} · días activos seguidos: {e['dias_activos']} · "
              f"hábitos marcados: {e['contadores'].get('habitos', 0)}", "Logros:"]
    for lg in e["logros"]:
        lineas.append(f"- {lg['icono']} {lg['nombre']}: " + (f"desbloqueado el {lg['fecha']}" if lg["fecha"] else f"{lg['avance']}/{lg['meta']}")
                      + f" ({lg['desc']} +{lg['monedas']} monedas)")
    if e["historial"]:
        lineas.append("Lo último que ganó: " + "; ".join(f"{h['motivo']} (+{h['xp']} XP)" for h in e["historial"][:8]))
    return "\n".join(lineas)


def ver_aprende_hoy(_: dict) -> str:
    w = _w()
    a = w.juego.estado(w.ahora())["aprende"]
    p = a["pildora"]
    lineas = [f"PÍLDORA DEL DÍA ({p['tema']}) — {p['titulo']}: {p['texto']}" + (" [ya leída]" if a["pildora_leida"] else ""), ""]
    if a["quiz"]:
        lineas.append(f"Cuestionario de hoy ya respondido: {a['quiz']['buenas']}/5.")
    else:
        lineas.append("CUESTIONARIO DE HOY (hazle las preguntas al usuario y envía sus respuestas con responder_cuestionario):")
        for q in a["preguntas"]:
            lineas.append(f"{q['n'] + 1}. {q['pregunta']} " + " ".join(f"({k + 1}) {o}" for k, o in enumerate(q["opciones"])))
    return "\n".join(lineas)


def marcar_pildora_leida(_: dict) -> str:
    w = _w()
    res = w.juego.leer_pildora(w.ahora().date())
    return "Píldora marcada como leída." + _premio_txt(res)


def responder_cuestionario(a: dict) -> str:
    w = _w()
    resp = a.get("respuestas")
    if not isinstance(resp, list) or len(resp) != 5:
        raise ErrorUsuario("Envía las 5 respuestas como números de opción (1, 2 o 3), en orden.")
    try:
        cero = [int(x) - 1 for x in resp]
    except (TypeError, ValueError):
        raise ErrorUsuario("Las respuestas deben ser números de opción (1, 2 o 3).") from None
    res = _juego_llamar(lambda: w.juego.responder_quiz(w.ahora().date(), cero))
    det = "; ".join(f"{r['n'] + 1}: {'bien' if r['ok'] else 'mal (era la ' + str(r['correcta'] + 1) + ')'} — {r['explicacion']}" for r in res["resultado"])
    return f"Acertó {res['buenas']} de 5. {det}" + _premio_txt(res)


def comprar_en_tienda(a: dict) -> str:
    w = _w()
    res = _juego_llamar(lambda: w.juego.comprar(str(a.get("articulo", "")).strip(), w.ahora().date()))
    return res["mensaje"]


def ver_tienda(_: dict) -> str:
    w = _w()
    e = w.juego.estado(w.ahora())
    lineas = [f"Monedas: {e['monedas']}.", "Artículos (id · nombre · costo · tiene/máximo):"]
    lineas += [f"- {t['id']} · {t['nombre']} · {t['costo']} · {t['tengo']}/{t['max']}" for t in e["tienda"]]
    lineas.append("Recompensas personales: " + (", ".join(f"{r['nombre']} ({r['costo']})" for r in e["recompensas"]) or "ninguna"))
    return "\n".join(lineas)


def avisar_descanso(a: dict) -> str:
    w = _w()
    res = _juego_llamar(lambda: w.juego.avisar_descanso(a.get("fecha") or "hoy", w.ahora().date(), bool(a.get("quitar"))))
    return res["mensaje"]


def escribir_diario(a: dict) -> str:
    w = _w()
    res = _juego_llamar(lambda: w.juego.guardar_reflexion(w.ahora().date(), a.get("animo"), a.get("texto", "")))
    return res["mensaje"] + _premio_txt(res)


def ver_diario(_: dict) -> str:
    w = _w()
    e = w.juego.estado(w.ahora())
    if not e["diario"]:
        return "El diario está vacío. Pregúntale cómo le fue hoy (ánimo de 1 a 5 y una frase) y guárdalo con escribir_diario."
    return "Diario (más reciente primero):\n" + "\n".join(f"- {x['fecha']}: ánimo {x['animo']}/5 {x['icono']}" + (f" — {x['texto']}" if x["texto"] else "")
                                                         for x in e["diario"])


def abrir_adviento(a: dict) -> str:
    w = _w()
    res = _juego_llamar(lambda: w.juego.abrir_adviento(w.ahora().date(), a.get("ventana")))
    return res["mensaje"] + _premio_txt(res)


def ideas_habitos(a: dict) -> str:
    w = _w()
    from .juego import CATEGORIAS, categoria
    e = w.juego.estado(w.ahora())
    cat = _juego_llamar(lambda: categoria(a["categoria"])) if a.get("categoria") else None
    lineas = ["Ideas de hábitos (nombre · categoría · cuándo · mínimo). Para agregar una usa crear_habito con esos datos:"]
    for i in e["ideas"]:
        if (cat and i["categoria"] != cat) or i["ya"]:
            continue
        lineas.append(f"- {i['nombre']} · {CATEGORIAS[i['categoria']]['corto']} · {i['dificultad']} · cuándo: {i['cuando']} · mínimo: {i['minimo']}")
    return "\n".join(lineas)


def nombrar_companero(a: dict) -> str:
    w = _w()
    return _juego_llamar(lambda: w.juego.ajustes({"mascota": a.get("nombre")}))["mensaje"]


def monedas_prueba(a: dict) -> str:
    w = _w()
    return _juego_llamar(lambda: w.juego.ajustes({"monedas_prueba": a.get("cantidad", 100)}))["mensaje"]


def personalizar_ciudad(a: dict) -> str:
    w = _w()
    j = w.juego
    if a.get("ver"):
        e = j.estado(w.ahora())["personal"]
        suelos = ", ".join(f"{k} ({v['nombre']}, {'desbloqueado' if k == 'pasto' or k in e['suelos'] else str(v['costo']) + ' monedas'})"
                           for k, v in e["catalogo_suelos"].items())
        return (f"Nombre: {e['nombre'] or '(sin nombre)'}. Suelo actual: {e['suelo']}. Suelos: {suelos}. "
                f"Techos personalizados: {e['techos'] or 'ninguno'}. Para mover objetos el usuario usa «🎨 Personalizar mi ciudad» en la app.")
    if a.get("desbloquear_suelo"):
        return _juego_llamar(lambda: j.comprar("suelo-" + str(a["desbloquear_suelo"]), w.ahora().date()))["mensaje"]
    c = {}
    if a.get("suelo"):
        c["suelo"] = a["suelo"]
    if a.get("nombre") is not None:
        c["nombre"] = a["nombre"]
    if a.get("techos"):
        actual = dict(j.estado(w.ahora())["personal"]["techos"])
        actual.update(a["techos"])
        c["techos"] = actual
    if not c:
        return "Dime qué cambiar: suelo, nombre o color de techos (o ver=true)."
    return _juego_llamar(lambda: j.ajustes({"ciudad": c}))["mensaje"]


def ver_coleccion(_: dict) -> str:
    w = _w()
    e = w.juego.estado(w.ahora())
    if not e["estatuas"]:
        return ("Aún no tiene estatuas. Se ganan completando las 5 misiones de la semana temática, con rachas de 30, 100 y 365 días "
                "en un hábito, y abriendo la ventana 24 del adviento.")
    return "Colección de estatuas:\n" + "\n".join(f"- {x['icono']} {x['nombre']} — {x['motivo']} ({x['fecha']})" for x in e["estatuas"])


def registrar_cantidad(a: dict) -> str:
    w = _w()
    res = _juego_llamar(lambda: w.juego.registrar_cantidad(a.get("habito", ""), w.ahora().date(), a.get("cantidad"),
                                                           a.get("sumar", True) is not False, a.get("dia")))
    return res["mensaje"] + _premio_txt(res)


def anotar_recaida(a: dict) -> str:
    w = _w()
    return _juego_llamar(lambda: w.juego.recaida(a.get("habito", ""), w.ahora().date(), bool(a.get("deshacer"))))["mensaje"]


def _rutina_llamar(fn):
    from .rutina import ErrorRutina
    from .juego import ErrorJuego
    from .google_api import EscrituraDesactivada
    try:
        return fn()
    except (ErrorRutina, ErrorJuego, EscrituraDesactivada) as e:
        raise ErrorUsuario(str(e)) from None
    except PermissionError:
        raise ErrorUsuario("Orga no está conectado a Google. El usuario debe entrar a Orga y pulsar «Conectar Google».") from None


def ver_rutina(a: dict) -> str:
    w = _w()
    dia = _rutina_llamar(lambda: w.fecha_rutina(a.get("fecha")))
    return w.rutinas.texto(w.rutinas.del_dia(dia), dia)


def crear_rutina(a: dict) -> str:
    w = _w()
    dia = _rutina_llamar(lambda: w.fecha_rutina(a.get("fecha")))
    r = _rutina_llamar(lambda: w.rutina_crear(dia, {k: a.get(k) for k in ("desde", "hasta", "max_tareas", "minutos")}))
    return (r.get("aviso", "") + "\n" if r.get("aviso") else "") + w.rutinas.texto(r, dia)


def guardar_rutina(a: dict) -> str:
    w = _w()
    dia = _rutina_llamar(lambda: w.fecha_rutina(a.get("fecha")))
    r = _rutina_llamar(lambda: w.rutinas.bloques_propios(dia, a.get("bloques"), str(a.get("resumen") or "")))
    return "Rutina guardada.\n" + w.rutinas.texto(r, dia)


def marcar_bloque_rutina(a: dict) -> str:
    w = _w()
    dia = _rutina_llamar(lambda: w.fecha_rutina(a.get("fecha")))
    res = _rutina_llamar(lambda: w.rutina_marcar(dia, str(a.get("id", "")), a.get("hecho", True) is not False))
    return res["mensaje"] + _premio_txt(res if a.get("hecho", True) is not False else None)


def quitar_bloque_rutina(a: dict) -> str:
    w = _w()
    dia = _rutina_llamar(lambda: w.fecha_rutina(a.get("fecha")))
    _rutina_llamar(lambda: w.rutinas.quitar(dia, str(a.get("id", ""))))
    return "Bloque quitado de la rutina."


def rutina_en_calendario(a: dict) -> str:
    w = _w()
    dia = _rutina_llamar(lambda: w.fecha_rutina(a.get("fecha")))
    return _rutina_llamar(lambda: w.rutina_calendario(dia))


def ciudad_ayuda(_: dict) -> str:
    return orga_ayuda({}, CIUDAD_NOMBRES - {"ciudad_ayuda", "ciudad_accion"})


def ciudad_accion(a: dict) -> str:
    nombre = str(a.get("accion", "")).strip()
    if nombre in ("ciudad_ayuda", "ciudad_accion") or nombre not in CIUDAD_NOMBRES:
        raise ErrorUsuario(f"No existe la acción «{nombre}» en Mi Ciudad. Llama a ciudad_ayuda para ver la lista.")
    return orga_accion(a, CIUDAD_NOMBRES)


def orga_ayuda(_: dict, permitidas: set | None = None) -> str:
    lineas = ["Acciones disponibles (úsalas con la acción comodín si no aparecen como herramienta propia):"]
    for n, (_, d, props, req, _) in HERRAMIENTAS.items():
        if n in ("orga_accion", "orga_ayuda") or (permitidas is not None and n not in permitidas) or (permitidas is None and n not in ORGA_NOMBRES):
            continue
        campos = ", ".join(f"{k}{'*' if k in req else ''} ({v.get('type', 'object')})" for k, v in props.items()) or "sin datos"
        lineas.append(f"- {n}: {d} Datos: {campos}")
    lineas.append("(* = obligatorio)")
    return "\n".join(lineas)


def orga_accion(a: dict, permitidas: set | None = None) -> str:
    nombre = str(a.get("accion", "")).strip()
    if nombre in ("orga_accion", "orga_ayuda", "ciudad_accion", "ciudad_ayuda", "oficina_accion", "oficina_ayuda") or nombre not in HERRAMIENTAS \
            or (permitidas is not None and nombre not in permitidas) or (permitidas is None and nombre not in ORGA_NOMBRES):
        raise ErrorUsuario(f"No existe la acción «{nombre}». Llama a orga_ayuda para ver la lista.")
    datos = a.get("datos") or {}
    if isinstance(datos, str):
        try:
            datos = json.loads(datos)
        except ValueError:
            raise ErrorUsuario("«datos» debe ser un objeto JSON.") from None
    return HERRAMIENTAS[nombre][0](datos if isinstance(datos, dict) else {})


def _p(tipo: str, desc: str) -> dict:
    return {"type": tipo, "description": desc}


SOLO_LECTURA = {"readOnlyHint": True, "openWorldHint": True}
ESCRITURA = {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": True}
HERRAMIENTAS = {
    "ver_resumen": (ver_resumen, "Panorama completo: agenda de los próximos 7 días, exámenes de los próximos 30, huecos libres de hoy, metas, tareas pendientes y lo completado hoy. Úsalo primero para planificar o aconsejar.",
                    {}, [], SOLO_LECTURA),
    "ver_agenda": (ver_agenda, "Eventos de Google Calendar (con sus ids) y tareas que vencen, para uno o varios días.",
                   {"fecha": _p("string", "Primer día, AAAA-MM-DD (por defecto hoy)"), "dias": _p("integer", "Cuántos días mostrar, 1 a 14 (por defecto 1)")}, [], SOLO_LECTURA),
    "ver_tareas": (ver_tareas, "Tareas pendientes de Google Tasks con su id, fecha y proyecto, y lo completado hoy.",
                   {"proyecto": _p("string", "Nombre o id de un proyecto para ver solo sus tareas (opcional)"),
                    "incluir_completadas": _p("boolean", "true para listar también las completadas de los últimos 14 días (para reabrirlas)")}, [], SOLO_LECTURA),
    "ver_proyectos": (ver_proyectos, "Proyectos del usuario (las listas de Google Tasks) con su id y cuántas tareas pendientes tienen.", {}, [], SOLO_LECTURA),
    "ver_huecos_libres": (ver_huecos_libres, "Tiempo libre de un día entre dos horas, descontando los eventos del calendario.",
                          {"fecha": _p("string", "AAAA-MM-DD (por defecto hoy)"), "desde": _p("string", "HH:MM (por defecto el inicio de su horario productivo)"),
                           "hasta": _p("string", "HH:MM (por defecto el fin de su horario productivo)")}, [], SOLO_LECTURA),
    "ver_metas": (ver_metas, "Metas personales del usuario guardadas en Orga.", {}, [], SOLO_LECTURA),
    "crear_tarea": (crear_tarea, "Crea una tarea en Google Tasks.",
                    {"titulo": _p("string", "Título de la tarea"), "fecha": _p("string", "Vencimiento AAAA-MM-DD (opcional)"), "notas": _p("string", "Notas (opcional)"),
                     "proyecto": _p("string", "Nombre o id del proyecto donde crearla (opcional; por defecto el primero)")},
                    ["titulo"], ESCRITURA),
    "editar_tarea": (editar_tarea, "Edita una tarea: cambia su título (nombre), notas, fecha o la mueve a otro proyecto. Solo envía lo que cambia.",
                     {"id": _p("string", "id de la tarea (de ver_tareas)"), "titulo": _p("string", "Nuevo título"), "notas": _p("string", "Nuevas notas (reemplazan las anteriores)"),
                      "fecha": _p("string", "Nueva fecha AAAA-MM-DD; vacío para quitar la fecha"), "proyecto": _p("string", "Nombre o id del proyecto al que moverla")},
                     ["id"], ESCRITURA),
    "borrar_tarea": (borrar_tarea, "Borra una tarea (no la marca como hecha: la elimina). Confirma con el usuario antes.",
                     {"id": _p("string", "id de la tarea (de ver_tareas)")}, ["id"], {**ESCRITURA, "destructiveHint": True}),
    "reabrir_tarea": (reabrir_tarea, "Vuelve a poner como pendiente una tarea completada.",
                      {"id": _p("string", "id de la tarea completada (de ver_tareas con incluir_completadas=true)")}, ["id"], ESCRITURA),
    "crear_proyecto": (crear_proyecto, "Crea un proyecto nuevo (una lista en Google Tasks).", {"nombre": _p("string", "Nombre del proyecto")}, ["nombre"], ESCRITURA),
    "renombrar_proyecto": (renombrar_proyecto, "Cambia el nombre de un proyecto.",
                           {"proyecto": _p("string", "Nombre actual o id"), "nombre_nuevo": _p("string", "Nombre nuevo")}, ["proyecto", "nombre_nuevo"], ESCRITURA),
    "borrar_proyecto": (borrar_proyecto, "Borra un proyecto y todas sus tareas. Requiere confirmado=true después de preguntar al usuario.",
                        {"proyecto": _p("string", "Nombre o id"), "confirmado": _p("boolean", "true solo si el usuario ya confirmó")}, ["proyecto"],
                        {**ESCRITURA, "destructiveHint": True}),
    "completar_tarea": (completar_tarea, "Marca una tarea como completada.", {"id": _p("string", "id de la tarea (de ver_tareas)")}, ["id"], ESCRITURA),
    "reprogramar_tarea": (reprogramar_tarea, "Cambia la fecha de una tarea (fecha vacía la deja sin fecha).",
                          {"id": _p("string", "id de la tarea (de ver_tareas)"), "fecha": _p("string", "Nueva fecha AAAA-MM-DD")}, ["id"], ESCRITURA),
    "crear_evento": (crear_evento, "Crea un evento o bloque de tiempo en Google Calendar (queda marcado como de Orga).",
                     {"titulo": _p("string", "Título"), "fecha": _p("string", "AAAA-MM-DD"), "hora_inicio": _p("string", "HH:MM"), "hora_fin": _p("string", "HH:MM"),
                      "nota": _p("string", "Descripción (opcional)")}, ["titulo", "fecha", "hora_inicio", "hora_fin"], ESCRITURA),
    "editar_evento": (editar_evento, "Edita un evento de cualquiera de sus calendarios: título, fecha, horario o descripción. Solo envía lo que cambia; si cambias la fecha sin horas, conserva el horario.",
                      {"id": _p("string", "id del evento (de ver_agenda)"), "titulo": _p("string", "Nuevo título"), "fecha": _p("string", "Nueva fecha AAAA-MM-DD"),
                       "hora_inicio": _p("string", "HH:MM"), "hora_fin": _p("string", "HH:MM (si solo cambias el inicio, se conserva la duración)"),
                       "nota": _p("string", "Nueva descripción")}, ["id"], ESCRITURA),
    "borrar_evento": (borrar_evento, "Borra un evento. Los de Orga se borran directo; los de otros calendarios requieren confirmado=true después de preguntar al usuario.",
                      {"id": _p("string", "id del evento (de ver_agenda)"), "confirmado": _p("boolean", "true solo si el usuario ya confirmó")}, ["id"],
                      {**ESCRITURA, "destructiveHint": True}),
    "guardar_horario": (guardar_horario, "Guarda el horario del día que armaste para que aparezca en la sección «Tu horario» de Orga (solo hoy o mañana). Opcionalmente lo pone en Google Calendar.",
                        {"fecha": _p("string", "AAAA-MM-DD, hoy o mañana (por defecto hoy)"), "resumen": _p("string", "2-3 frases sobre el día"),
                         "prioridades": {"type": "array", "items": {"type": "string"}, "description": "Las 3 cosas más importantes"},
                         "bloques": {"type": "array", "description": "Bloques en orden; incluye los eventos existentes con tipo «evento»",
                                     "items": {"type": "object", "properties": {"inicio": _p("string", "HH:MM"), "fin": _p("string", "HH:MM"), "titulo": _p("string", "Título"),
                                                                                "tipo": {"type": "string", "enum": TIPOS_BLOQUE}, "nota": _p("string", "Primer paso o consejo")},
                                               "required": ["inicio", "fin", "titulo", "tipo"]}},
                         "consejo": _p("string", "Un consejo para el día"),
                         "para_otro_dia": {"type": "array", "items": {"type": "string"}, "description": "Tareas que no entraron"},
                         "poner_en_calendario": _p("boolean", "true para crear también los bloques en Google Calendar")},
                        ["bloques"], ESCRITURA),
    "ver_plan_estudio": (ver_plan_estudio, "Plan de estudio de la sección «Estudio» de Orga: materias (prioridad, examen, horas planificadas y hechas) y bloques por día con sus ids.",
                         {"desde": _p("string", "Mostrar bloques desde esta fecha AAAA-MM-DD (por defecto hoy)")}, [], SOLO_LECTURA),
    "guardar_materia": (guardar_materia, "Crea una materia del plan de estudio, o actualiza la que tenga ese nombre (prioridad, examen, meta de horas, nombre corto). "
                        "Con tipo=«curso» va a la pestaña «Estudio de cursos» (inglés, Excel, Python, Power BI…: dedicación constante con meta semanal); "
                        "con tipo=«examen» (por defecto) va a «Estudio» (finales, entregas).",
                        {"nombre": _p("string", "Nombre completo, p. ej. «Final Econometría»"),
                         "corto": _p("string", "Etiqueta corta para los bloques, p. ej. «Final Eco» (máx. 18 letras)"),
                         "prioridad": {"type": "string", "enum": ["alta", "media", "baja"], "description": "Prioridad de la materia"},
                         "examen": _p("string", "Fecha del examen o entrega AAAA-MM-DD (opcional; vacío para quitarla)"),
                         "horas_objetivo": _p("number", "Horas de estudio que quiere dedicarle (opcional)"),
                         "nombre_nuevo": _p("string", "Para renombrar la materia (opcional)"),
                         "tipo": {"type": "string", "enum": ["examen", "curso"], "description": "examen: sección Estudio · curso: pestaña Estudio de cursos"},
                         "meta_semanal": _p("number", "Solo cursos: horas por semana que quiere dedicarle"),
                         "nivel": _p("string", "Solo cursos: nivel o módulo actual, p. ej. «Básico 1»")}, ["nombre"], ESCRITURA),
    "registrar_sesion_curso": (registrar_sesion_curso, "Registra una sesión de estudio YA HECHA (termina ahora) de una materia o curso, para llevar la cuenta de horas de la semana.",
                               {"materia": _p("string", "Nombre, nombre corto o id"), "minutos": _p("number", "Duración en minutos (5-600)"),
                                "titulo": _p("string", "Qué hizo, p. ej. «Listening unidad 2» (opcional)")}, ["materia", "minutos"], ESCRITURA),
    "quitar_materia": (quitar_materia, "Quita una materia del plan de estudio.",
                       {"materia": _p("string", "Nombre, nombre corto o id"), "borrar_bloques": _p("boolean", "true para borrar también sus bloques")},
                       ["materia"], {**ESCRITURA, "destructiveHint": True}),
    "crear_bloques_estudio": (crear_bloques_estudio, "Crea bloques de estudio (y descansos) en la sección «Estudio» de Orga. Antes revisa ver_agenda para no chocar con clases. "
                              "Reparte más tiempo a la prioridad alta y a lo que tiene examen más cerca; bloques de 45-120 min con descansos.",
                              {"bloques": {"type": "array", "description": "Bloques en orden",
                                           "items": {"type": "object", "properties": {
                                               "fecha": _p("string", "AAAA-MM-DD"), "inicio": _p("string", "HH:MM"), "fin": _p("string", "HH:MM"),
                                               "materia": _p("string", "Nombre, nombre corto o id de la materia (no hace falta en descansos)"),
                                               "titulo": _p("string", "Qué hacer: «Ejercicios tipo examen»"),
                                               "tipo": {"type": "string", "enum": ["estudio", "descanso"]},
                                               "prioridad": {"type": "string", "enum": ["alta", "media", "baja"], "description": "Si se omite, usa la de la materia"}},
                                               "required": ["fecha", "inicio", "fin"]}},
                               "notas_dia": {"type": "array", "description": "Nota corta por día, p. ej. «Día libre, más carga»",
                                             "items": {"type": "object", "properties": {"fecha": _p("string", "AAAA-MM-DD"), "nota": _p("string", "Nota")},
                                                       "required": ["fecha", "nota"]}},
                               "reemplazar_dias": _p("boolean", "true para borrar antes los bloques que ya había en esos días"),
                               "poner_en_calendario": _p("boolean", "true para crear también los bloques de estudio en Google Calendar")},
                              ["bloques"], ESCRITURA),
    "editar_bloque_estudio": (editar_bloque_estudio, "Edita un bloque del plan de estudio (horario, fecha, título, materia, prioridad) o lo marca como hecho. Solo envía lo que cambia.",
                              {"id": _p("string", "id del bloque (de ver_plan_estudio)"), "fecha": _p("string", "AAAA-MM-DD"), "inicio": _p("string", "HH:MM"),
                               "fin": _p("string", "HH:MM"), "titulo": _p("string", "Nuevo título"), "materia": _p("string", "Nombre o id de la materia"),
                               "prioridad": {"type": "string", "enum": ["alta", "media", "baja"]}, "hecho": _p("boolean", "true si ya lo estudió")},
                              ["id"], ESCRITURA),
    "borrar_bloques_estudio": (borrar_bloques_estudio, "Borra bloques del plan de estudio por ids, por fecha, por materia, o todo el plan (todo=true necesita confirmado=true).",
                               {"ids": {"type": "array", "items": {"type": "string"}, "description": "ids de bloques"}, "fecha": _p("string", "AAAA-MM-DD"),
                                "materia": _p("string", "Nombre o id"), "todo": _p("boolean", "Borrar todo el plan"),
                                "confirmado": _p("boolean", "true solo si el usuario ya confirmó borrar todo")}, [], {**ESCRITURA, "destructiveHint": True}),
    "marcar_cumplido": (marcar_cumplido, "Marca (o desmarca) un evento de hoy como cumplido en la agenda de Orga.",
                        {"id": _p("string", "id del evento (de ver_agenda)"), "hecho": _p("boolean", "false para desmarcar")}, ["id"], ESCRITURA),
    "agregar_meta": (agregar_meta, "Guarda una meta personal nueva.", {"meta": _p("string", "La meta"), "porque": _p("string", "Por qué le importa (opcional)")},
                     ["meta"], ESCRITURA),
    "quitar_meta": (quitar_meta, "Quita una meta (cumplida o descartada).", {"id": _p("string", "id de la meta (de ver_metas)")}, ["id"], {**ESCRITURA, "destructiveHint": True}),
}


_CAT = "Aprendizaje, Físico, Disciplina, Bienestar, Social o Finanzas"
HERRAMIENTAS.update({
    "ver_mi_ciudad": (ver_mi_ciudad, "App «Mi Ciudad»: nivel, XP, monedas, hábitos (id, racha, fuerza, si está hecho hoy), misiones del día y edificios. Úsalo antes de crear o marcar hábitos.",
                      {}, [], SOLO_LECTURA),
    "crear_habito": (crear_habito, "Crea un hábito en «Mi Ciudad». Cada vez que se marca da XP y monedas según la dificultad. Sugiere un «cuándo» concreto (después de… / a las…) y una versión mínima para días difíciles.",
                     {"nombre": _p("string", "Nombre corto, ej. «Estudiar 25 minutos»"), "categoria": _p("string", _CAT),
                      "dificultad": {"type": "string", "enum": ["facil", "media", "dificil"], "description": "facil 10 XP, media 20 XP, dificil 30 XP"},
                      "frecuencia": _p("string", "«diario», «3 por semana» o días como «lun, mie, vie» (por defecto diario)"),
                      "cuando": _p("string", "Disparador: «Después de almorzar», «7:00 pm» (opcional)"),
                      "minimo": _p("string", "Versión mínima para días difíciles, ej. «5 minutos» (opcional)"),
                      "meta": _p("integer", "Meta diaria de cantidad, ej. 20 (opcional; se cumple al llegar)"), "unidad": _p("string", "Unidad de la meta, ej. «páginas»"),
                      "tipo": {"type": "string", "enum": ["positivo", "negativo"], "description": "negativo = hábito para dejar algo (marcar = hoy lo evitó)"}},
                     ["nombre"], ESCRITURA),
    "editar_habito": (editar_habito, "Edita un hábito: nombre, categoría, dificultad, frecuencia, cuándo, mínimo, o lo archiva (archivado=true) / reactiva (false).",
                      {"habito": _p("string", "id o nombre del hábito"), "nombre_nuevo": _p("string", "Nuevo nombre"), "categoria": _p("string", _CAT),
                       "dificultad": {"type": "string", "enum": ["facil", "media", "dificil"]}, "frecuencia": _p("string", "Igual que en crear_habito"),
                       "cuando": _p("string", "Disparador"), "minimo": _p("string", "Versión mínima"), "archivado": _p("boolean", "true para archivar"),
                       "meta": _p("integer", "Meta diaria (0 la quita)"), "unidad": _p("string", "Unidad de la meta"),
                       "tipo": {"type": "string", "enum": ["positivo", "negativo"]}},
                      ["habito"], ESCRITURA),
    "borrar_habito": (borrar_habito, "Borra un hábito y su historial (mejor archivarlo). Requiere confirmado=true tras preguntar.",
                      {"habito": _p("string", "id o nombre"), "confirmado": _p("boolean", "true solo si el usuario ya confirmó")}, ["habito"],
                      {**ESCRITURA, "destructiveHint": True}),
    "marcar_habito": (marcar_habito, "Marca un hábito como hecho hoy (o ayer, si se le olvidó). minimo=true si solo hizo la versión mínima (mitad de premio, mantiene la racha). deshacer=true para desmarcar.",
                      {"habito": _p("string", "id o nombre"), "dia": _p("string", "«hoy» (por defecto) o «ayer»"),
                       "minimo": _p("boolean", "Solo hizo la versión mínima"), "deshacer": _p("boolean", "Desmarcar")}, ["habito"], ESCRITURA),
    "crear_mision": (crear_mision, "Crea una misión (reto puntual, se hace una vez) en «Mi Ciudad».",
                     {"titulo": _p("string", "Título"), "descripcion": _p("string", "Detalle (opcional)"), "categoria": _p("string", _CAT),
                      "dificultad": {"type": "string", "enum": ["facil", "media", "dificil"], "description": "facil 15 XP, media 25 XP, dificil 40 XP"},
                      "fecha": _p("string", "Para cuándo, AAAA-MM-DD (opcional)")}, ["titulo"], ESCRITURA),
    "completar_mision": (completar_mision, "Marca como hecha una misión (propia, sugerida del día o de la semana temática; ids en ver_mi_ciudad).",
                         {"id": _p("string", "id de la misión")}, ["id"], ESCRITURA),
    "borrar_mision": (borrar_mision, "Borra una misión propia.", {"id": _p("string", "id o título")}, ["id"], {**ESCRITURA, "destructiveHint": True}),
    "crear_recompensa": (crear_recompensa, "Agrega (o cambia el precio de) una recompensa personal en la tienda, que el usuario canjea con sus monedas. Ej. «Ver un capítulo» 100.",
                         {"nombre": _p("string", "Recompensa"), "costo": _p("integer", "Monedas, 5 a 5000")}, ["nombre", "costo"], ESCRITURA),
    "orga_ayuda": (orga_ayuda, "Lista TODAS las acciones de Orga con sus datos, incluidas las nuevas que quizá no aparecen aún como herramienta en este chat.",
                   {}, [], SOLO_LECTURA),
    "orga_accion": (orga_accion, "Ejecuta cualquier acción de Orga por su nombre (ver orga_ayuda). Úsala cuando el usuario pida algo de Orga para lo que no tengas una herramienta propia; las confirmaciones y bloqueos de Orga siguen aplicando.",
                    {"accion": _p("string", "Nombre de la acción, ej. «crear_habito»"), "datos": {"type": "object", "description": "Los datos de esa acción"}},
                    ["accion"], {**ESCRITURA, "destructiveHint": True}),
})
HERRAMIENTAS.update({
    "ver_logros": (ver_logros, "Logros de Mi Ciudad (desbloqueados y avance), mejor racha y lo último que ganó.", {}, [], SOLO_LECTURA),
    "ver_tienda": (ver_tienda, "Monedas, artículos de la tienda (escudo de racha y adornos de la ciudad) y recompensas personales.", {}, [], SOLO_LECTURA),
    "personalizar_ciudad": (personalizar_ciudad, "Personaliza la ciudad: ver=true muestra el diseño y suelos; suelo (pasto, primavera, arena, otono, nieve, magia: debe estar desbloqueado); desbloquear_suelo (compra un suelo con monedas, confirma antes); nombre de la ciudad; techos {categoria: '#rrggbb'} (categorías: disciplina, aprendizaje, finanzas, fisico, social, bienestar). Mover objetos se hace en la app con «🎨 Personalizar mi ciudad».",
                            {"ver": _p("boolean", "Solo mostrar el diseño actual"), "suelo": _p("string", "Suelo a usar"),
                             "desbloquear_suelo": _p("string", "Suelo a comprar"), "nombre": _p("string", "Nombre de la ciudad, máx. 24"),
                             "techos": {"type": "object", "description": "Colores de techo por categoría, en #rrggbb", "additionalProperties": {"type": "string"}}}, [], ESCRITURA),
    "monedas_prueba": (monedas_prueba, "Modo prueba: da monedas gratis al usuario para probar la tienda (cantidad 1-5000), o quita las de prueba con cantidad 0. Úsalo solo si el usuario lo pide.",
                       {"cantidad": _p("integer", "Monedas a dar; 0 quita las de prueba")}, [], ESCRITURA),
    "comprar_en_tienda": (comprar_en_tienda, "Compra un artículo (id de ver_tienda: escudo, arbol, flores, farol, banca, fuente, estatua) o canjea una recompensa personal por su nombre. Confirma antes con el usuario.",
                          {"articulo": _p("string", "id del artículo o nombre de la recompensa")}, ["articulo"], ESCRITURA),
    "ver_aprende_hoy": (ver_aprende_hoy, "La píldora del día y las 5 preguntas del cuestionario diario (para hacérselas al usuario).", {}, [], SOLO_LECTURA),
    "marcar_pildora_leida": (marcar_pildora_leida, "Marca la píldora del día como leída (+5 XP una vez al día).", {}, [], ESCRITURA),
    "responder_cuestionario": (responder_cuestionario, "Envía las 5 respuestas del usuario al cuestionario de hoy (solo una vez al día). No le digas las respuestas antes.",
                               {"respuestas": {"type": "array", "items": {"type": "integer"}, "description": "Número de opción elegida (1, 2 o 3) para cada pregunta, en orden"}},
                               ["respuestas"], ESCRITURA),
    "ciudad_ayuda": (ciudad_ayuda, "Lista todas las acciones de Mi Ciudad con sus datos, incluidas las nuevas que quizá no aparecen aún como herramienta.", {}, [], SOLO_LECTURA),
    "ciudad_accion": (ciudad_accion, "Ejecuta cualquier acción de Mi Ciudad por su nombre (ver ciudad_ayuda) cuando no tengas una herramienta propia para eso.",
                      {"accion": _p("string", "Nombre de la acción"), "datos": {"type": "object", "description": "Los datos de esa acción"}},
                      ["accion"], {**ESCRITURA, "destructiveHint": True}),
})
HERRAMIENTAS.update({
    "avisar_descanso": (avisar_descanso, "Avisa un día de descanso (hoy o futuro, máx. 2 por semana): ese día no se rompe ninguna racha. quitar=true lo deshace.",
                        {"fecha": _p("string", "«hoy», «mañana» o AAAA-MM-DD"), "quitar": _p("boolean", "true para quitar el descanso")}, [], ESCRITURA),
    "escribir_diario": (escribir_diario, "Guarda el diario de hoy: ánimo de 1 (mal) a 5 (excelente) y una frase opcional. La primera vez del día da +6 XP de Bienestar; si ya escribió, lo actualiza.",
                        {"animo": _p("integer", "1 a 5"), "texto": _p("string", "Cómo le fue, en una o dos frases (opcional)")}, ["animo"], ESCRITURA),
    "ver_diario": (ver_diario, "Las últimas entradas del diario (ánimo y frase de cada día).", {}, [], SOLO_LECTURA),
    "abrir_adviento": (abrir_adviento, "Diciembre: abre una ventana del calendario de adviento (1 al 24, hasta el día de hoy). Algunas regalan adornos para la ciudad.",
                       {"ventana": _p("integer", "Número de ventana; por defecto la de hoy")}, [], ESCRITURA),
    "ideas_habitos": (ideas_habitos, "Lista ideas de hábitos listas para agregar (con cuándo y versión mínima), opcionalmente de una categoría.",
                      {"categoria": _p("string", _CAT)}, [], SOLO_LECTURA),
    "nombrar_companero": (nombrar_companero, "Cambia el nombre del compañero (mascota) de la app.", {"nombre": _p("string", "Nombre nuevo, máx. 20 letras")},
                          ["nombre"], ESCRITURA),
    "ver_coleccion": (ver_coleccion, "Colección de estatuas ganadas (semanas temáticas, hitos de racha, adviento).", {}, [], SOLO_LECTURA),
})
_FECHA_R = _p("string", "«hoy» (por defecto), «mañana» o AAAA-MM-DD")
HERRAMIENTAS.update({
    "registrar_cantidad": (registrar_cantidad, "Hábitos con meta (ej. leer 20 páginas): suma lo que hizo hoy; al llegar a la meta se marca solo. sumar=false fija el total.",
                           {"habito": _p("string", "id o nombre"), "cantidad": _p("number", "Cuánto hizo (ej. 8)"),
                            "sumar": _p("boolean", "false para fijar el total en vez de sumar"), "dia": _p("string", "«hoy» o «ayer»")},
                           ["habito", "cantidad"], ESCRITURA),
    "anotar_recaida": (anotar_recaida, "Hábitos para dejar algo (tipo negativo): anota que hoy cayó (corta la racha, sin culpas). deshacer=true lo quita.",
                       {"habito": _p("string", "id o nombre"), "deshacer": _p("boolean", "Quitar la recaída de hoy")}, ["habito"], ESCRITURA),
    "ver_rutina": (ver_rutina, "La rutina del día (bloques con hora, tipo, id y si están cumplidos).", {"fecha": _FECHA_R}, [], SOLO_LECTURA),
    "crear_rutina": (crear_rutina, "Arma automáticamente la rutina del día con las tareas pendientes de Google Tasks (por urgencia), los eventos del calendario, almuerzo, cena, pausas y los hábitos que tocan. Reemplaza la rutina de ese día.",
                     {"fecha": _FECHA_R, "desde": _p("string", "Hora de inicio HH:MM (opcional)"), "hasta": _p("string", "Hora de fin HH:MM (por defecto 22:00)"),
                      "max_tareas": _p("integer", "Máximo de tareas (por defecto 6)"), "minutos": _p("integer", "Minutos por bloque de tarea (por defecto 45)")},
                     [], ESCRITURA),
    "guardar_rutina": (guardar_rutina, "Guarda una rutina armada por ti (reemplaza la de ese día). Úsala cuando el usuario quiera una rutina a su medida; antes mira ver_tareas/ver_agenda o ver_mi_ciudad. tipo: tarea, habito, evento, pausa, comida, estudio o libre; ref opcional: «lista_id:tarea_id» para tareas de Google o id del hábito.",
                       {"fecha": _FECHA_R, "resumen": _p("string", "Una frase que explique la rutina"),
                        "bloques": {"type": "array", "description": "Bloques del día", "items": {"type": "object", "properties": {
                            "inicio": _p("string", "HH:MM"), "fin": _p("string", "HH:MM"), "titulo": _p("string", "Qué hacer"),
                            "tipo": _p("string", "tarea, habito, evento, pausa, comida, estudio o libre"), "nota": _p("string", "Detalle (opcional)"),
                            "ref": _p("string", "Opcional")}, "required": ["inicio", "fin", "titulo"]}}},
                       ["bloques"], ESCRITURA),
    "marcar_bloque_rutina": (marcar_bloque_rutina, "Marca un bloque de la rutina como cumplido (o hecho=false para desmarcar). Si es una tarea la completa en Google Tasks; si es un hábito lo marca. Cumplir todos da +40 XP.",
                             {"id": _p("string", "id del bloque (de ver_rutina) o su título"), "fecha": _FECHA_R, "hecho": _p("boolean", "false para desmarcar")},
                             ["id"], ESCRITURA),
    "quitar_bloque_rutina": (quitar_bloque_rutina, "Quita un bloque de la rutina.", {"id": _p("string", "id del bloque"), "fecha": _FECHA_R}, ["id"],
                             {**ESCRITURA, "destructiveHint": True}),
    "rutina_en_calendario": (rutina_en_calendario, "Pone los bloques de la rutina en Google Calendar (reemplaza los que puso antes para ese día).",
                             {"fecha": _FECHA_R}, [], ESCRITURA),
})
# Solo en el conector de Mi Ciudad (el de Orga conserva las acciones básicas de hábitos)
SOLO_CIUDAD = {"personalizar_ciudad", "monedas_prueba", "ver_logros", "ver_tienda", "comprar_en_tienda", "ver_aprende_hoy", "marcar_pildora_leida", "responder_cuestionario",
               "ciudad_ayuda", "ciudad_accion", "avisar_descanso", "escribir_diario", "ver_diario", "abrir_adviento", "ideas_habitos",
               "nombrar_companero", "ver_coleccion", "registrar_cantidad", "anotar_recaida", "ver_rutina", "crear_rutina",
               "guardar_rutina", "marcar_bloque_rutina", "quitar_bloque_rutina", "rutina_en_calendario"}
CIUDAD_NOMBRES = {"ver_mi_ciudad", "crear_habito", "editar_habito", "borrar_habito", "marcar_habito", "crear_mision", "completar_mision",
                  "borrar_mision", "crear_recompensa"} | SOLO_CIUDAD
ORGA_NOMBRES = set(HERRAMIENTAS) - SOLO_CIUDAD

# ---------------------------------------------------------------- Mi Oficina IA


def _of(fn):
    from .oficina import ErrorOficina
    try:
        return fn()
    except ErrorOficina as e:
        raise ErrorUsuario(str(e)) from None


def ver_oficina(_: dict) -> str:
    w = _w()
    return w.oficina.texto(w.reportes_oficina())


def ver_agente(a: dict) -> str:
    w = _w()
    return _of(lambda: w.oficina.texto(w.reportes_oficina(), a.get("agente")))


def crear_tarea_agente(a: dict) -> str:
    w = _w()
    t = _of(lambda: w.oficina.crear_tarea(a.get("agente"), a.get("titulo"), a.get("detalle", ""), a.get("origen") or "claude"))
    return f"Tarea creada para {t['agente']}: «{t['titulo']}» (id={t['id']})."


def empezar_tarea(a: dict) -> str:
    w = _w()
    t = _of(lambda: w.oficina.mover_tarea(str(a.get("tarea", "")), "en_curso"))
    return f"«{t['titulo']}» está en curso. Haz el trabajo y luego usa entregar_trabajo con tarea={t['id']}."


def mover_tarea_oficina(a: dict) -> str:
    w = _w()
    t = _of(lambda: w.oficina.mover_tarea(str(a.get("tarea", "")), str(a.get("estado", ""))))
    return f"«{t['titulo']}» ahora está en «{t['estado']}»."


def editar_tarea_oficina(a: dict) -> str:
    w = _w()
    t = _of(lambda: w.oficina.editar_tarea(str(a.get("tarea", "")), a.get("titulo"), a.get("detalle"), a.get("agente")))
    return f"Tarea actualizada: «{t['titulo']}» ({t['agente']})."


def borrar_tarea_oficina(a: dict) -> str:
    w = _w()
    t = _of(lambda: w.oficina.borrar_tarea(str(a.get("tarea", ""))))
    return f"Borré la tarea «{t['titulo']}»."


def entregar_trabajo(a: dict) -> str:
    w = _w()
    e = _of(lambda: w.oficina.entregar(a.get("agente"), a.get("titulo"), a.get("contenido"), a.get("tarea") or None))
    return (f"Entrega guardada (id={e['id']}): «{e['titulo']}». El usuario la verá en «Para revisar» de Mi Oficina IA "
            "y podrá aprobarla o pedir cambios.")


def revisar_entrega(a: dict) -> str:
    w = _w()
    e = _of(lambda: w.oficina.revisar(str(a.get("entrega", "")), bool(a.get("aprobar")), a.get("comentario", "")))
    return f"Entrega «{e['titulo']}» {'aprobada' if e['estado'] == 'aprobada' else 'devuelta con cambios'}."


def responder_como_agente(a: dict) -> str:
    w = _w()
    m = _of(lambda: w.oficina.mensaje(a.get("agente"), a.get("texto"), de="agente"))
    return f"Mensaje enviado como {m['agente']}."


def pausar_agente(a: dict) -> str:
    w = _w()
    r = _of(lambda: w.oficina.pausar(a.get("agente"), a.get("pausa", True) is not False))
    return f"{r['agente']} {'quedó en pausa' if r['pausa'] else 'vuelve a trabajar'}."


def reporte_pendientes_oficina(_: dict) -> str:
    return _w().reportes_oficina(True)["tomas"]["texto"]


def reporte_finanzas_oficina(_: dict) -> str:
    return _w().reportes_oficina(True)["lucia"]["texto"]


def reporte_colegio_oficina(_: dict) -> str:
    return _w().reportes_oficina(True)["leo"]["texto"]


def _vz(fn):
    from .voces import ErrorVoz
    try:
        return fn()
    except ErrorVoz as e:
        raise ErrorUsuario(str(e)) from None


def ver_voces(_: dict) -> str:
    return _vz(lambda: _w().voces.texto())


def elegir_voz(a: dict) -> str:
    r = _vz(lambda: _w().voces.elegir_voz(a.get("agente"), a.get("voz")))
    return f"Listo: la voz de {r['agente']} ahora es {r['voz']['nombre']} ({r['voz']['desc']})."


def generar_voz(a: dict) -> str:
    au = _vz(lambda: _w().voces.generar(a.get("agente"), a.get("texto"), a.get("titulo", ""), a.get("modelo", "")))
    extra = ""
    if au.get("modelo") == "estudio":
        extra = (f" Hecho con Mi Estudio de Voz (gratis), dura {au.get('segundos', '?')} s y trae subtítulos .srt para CapCut; "
                 "también está en la app Mi Estudio de Voz → Historial.")
    return (f"Audio listo (id={au['id']}): «{au['titulo']}», voz {au['voz']}, {au['letras']} letras.{extra} El usuario lo escucha y "
            f"descarga en Mi Oficina → {au['agente'].capitalize()} → pestaña «🎙️ Voz».")


def elegir_motor_voz(a: dict) -> str:
    r = _vz(lambda: _w().voces.elegir_motor(a.get("agente"), a.get("motor")))
    nombre = "Mi Estudio de Voz (propio y gratis)" if r["motor"] == "estudio" else "ElevenLabs"
    return f"Listo: {r['agente']} ahora narra con {nombre}."


def actualizar_estado_vera(a: dict) -> str:
    e = _of(lambda: _w().oficina.actualizar_estado_vera(a.get("fecha"), a.get("estado"), a.get("videos"), a.get("nota", "")))
    from .oficina import NOMBRE_ANIME
    return (f"Estado de ANIME ZONE guardado: {e['fecha']} · {NOMBRE_ANIME[e['estado']]} · {len(e['videos'])} videos. "
            "Ya se ve en Mi Oficina → Vera → «Hoy en ANIME ZONE». (Esto no publica nada en redes.)")


def ver_estado_vera(_: dict) -> str:
    return _w().oficina.texto_vera()


def oficina_ayuda(_: dict) -> str:
    return orga_ayuda({}, OFICINA_NOMBRES - {"oficina_ayuda", "oficina_accion"})


def oficina_accion(a: dict) -> str:
    nombre = str(a.get("accion", "")).strip()
    if nombre in ("oficina_ayuda", "oficina_accion") or nombre not in OFICINA_NOMBRES:
        raise ErrorUsuario(f"No existe la acción «{nombre}» en Mi Oficina. Llama a oficina_ayuda para ver la lista.")
    return orga_accion(a, OFICINA_NOMBRES)


_AG = _p("string", "Agente: vera (YouTube), tomas (pendientes), lucia (finanzas), nico (nichos), sofia (freelance), diego (productos digitales), ana (contenido y afiliados), leo (Luis, finanzas del colegio)")
_TA = _p("string", "id de la tarea (de ver_oficina)")
HERRAMIENTAS.update({
    "ver_oficina": (ver_oficina, "Estado de Mi Oficina IA: cada agente con sus tareas, entregas y mensajes del usuario sin responder. Úsala primero.", {}, [], SOLO_LECTURA),
    "ver_agente": (ver_agente, "Detalle de un agente: misión, qué hace, todas sus tareas (con el detalle), entregas y reporte automático.", {"agente": _AG}, ["agente"], SOLO_LECTURA),
    "crear_tarea_agente": (crear_tarea_agente, "Crea un encargo para un agente.", {"agente": _AG, "titulo": _p("string", "Qué debe hacer"),
                           "detalle": _p("string", "Instrucciones, contexto y formato esperado")}, ["agente", "titulo"], ESCRITURA),
    "empezar_tarea": (empezar_tarea, "Marca una tarea como «Trabajando» antes de hacerla (el usuario ve al agente trabajando).", {"tarea": _TA}, ["tarea"], ESCRITURA),
    "entregar_trabajo": (entregar_trabajo, "Guarda el trabajo terminado de un agente para que el usuario lo revise. El contenido debe estar completo y listo para usar (markdown: títulos, listas, tablas). Si es de una tarea, pasa su id: queda «Para revisar».",
                         {"agente": _AG, "titulo": _p("string", "Título de la entrega"), "contenido": _p("string", "El trabajo completo en markdown"),
                          "tarea": _TA}, ["agente", "titulo", "contenido"], ESCRITURA),
    "mover_tarea_oficina": (mover_tarea_oficina, "Cambia el estado de una tarea: pendiente, en_curso, revision o hecha.", {"tarea": _TA, "estado": _p("string", "pendiente | en_curso | revision | hecha")}, ["tarea", "estado"], ESCRITURA),
    "editar_tarea_oficina": (editar_tarea_oficina, "Edita título, detalle o agente de una tarea.", {"tarea": _TA, "titulo": _p("string", "Nuevo título"),
                             "detalle": _p("string", "Nuevo detalle"), "agente": _AG}, ["tarea"], ESCRITURA),
    "borrar_tarea_oficina": (borrar_tarea_oficina, "Borra una tarea (confirma antes con el usuario).", {"tarea": _TA}, ["tarea"], {**ESCRITURA, "destructiveHint": True}),
    "revisar_entrega": (revisar_entrega, "Aprueba una entrega o la devuelve con cambios (solo si el usuario lo pide).", {"entrega": _p("string", "id de la entrega"),
                        "aprobar": _p("boolean", "true aprueba, false pide cambios"), "comentario": _p("string", "Qué cambiar")}, ["entrega", "aprobar"], ESCRITURA),
    "responder_como_agente": (responder_como_agente, "Responde en el chat del agente dentro de la app (por ejemplo a un ✉ mensaje del usuario).", {"agente": _AG, "texto": _p("string", "Respuesta")}, ["agente", "texto"], ESCRITURA),
    "pausar_agente": (pausar_agente, "Pone en pausa a un agente o lo reactiva (pausa=false).", {"agente": _AG, "pausa": _p("boolean", "true pausa, false reactiva")}, ["agente"], ESCRITURA),
    "reporte_pendientes": (reporte_pendientes_oficina, "Reporte de Tomás con los pendientes reales del usuario (Google Tasks y Calendar): vencidas, hoy, mañana y eventos.", {}, [], SOLO_LECTURA),
    "reporte_finanzas": (reporte_finanzas_oficina, "Reporte de Lucía: finanzas personales de Paulo (hoja FINANZAS PAULO): gastos del mes, categorías, presupuestos, ahorro y alertas. No incluye el colegio.", {}, [], SOLO_LECTURA),
    "reporte_colegio": (reporte_colegio_oficina, "Reporte de Luis: finanzas y movimientos diarios del colegio (Google Sheets «FINANZAS COLEGIO 2026»): cobros y gastos del día, últimos 7 días, mes contra mes anterior, en qué se fue el dinero, balance del año y alertas.", {}, [], SOLO_LECTURA),
    "actualizar_estado_vera": (actualizar_estado_vera, "Guarda el estado del día de ANIME ZONE (canal de Vera sobre Black Clover) y lo muestra en el panel «Hoy en ANIME ZONE» de la app. Cada llamada reemplaza el estado de esa fecha y se suma al historial. NO publica nada en redes: solo guarda y muestra. Con estado esperando_ok la oficina muestra «Pedido para Paulo: revisa los videos de mañana». No la uses en la revisión nocturna: el estado lo manda el canal «vera-youtube».",
                               {"fecha": _p("string", "Fecha de los videos, AAAA-MM-DD (hora de Lima)"),
                                "estado": {"type": "string", "enum": ["haciendo", "esperando_ok", "programado", "publicado", "error"],
                                           "description": "haciendo = haciendo los videos de mañana; esperando_ok = esperando el ok de Paulo; programado; publicado; error"},
                                "videos": {"type": "array", "description": "Videos del día (normalmente 2: 6:00 PM y 8:00 PM)",
                                           "items": {"type": "object", "properties": {
                                               "titulo": {"type": "string", "description": "Título del video"},
                                               "texto": {"type": "string", "description": "Texto del post con hashtags"},
                                               "hora": {"type": "string", "description": "Hora de publicación, por ejemplo 18:00"},
                                               "redes": {"type": "array", "items": {"type": "string"}, "description": "youtube, tiktok, instagram"},
                                               "duracion": {"type": "integer", "description": "Duración en segundos"}},
                                               "required": ["titulo"]}},
                                "nota": _p("string", "Nota corta opcional")}, ["fecha", "estado"], ESCRITURA),
    "ver_estado_vera": (ver_estado_vera, "Lee el estado actual de ANIME ZONE (videos del día, horas, redes) y el historial de lo publicado.", {}, [], SOLO_LECTURA),
    "ver_voces": (ver_voces, "Voces de Vera y Ana: con qué motor narra cada una (Mi Estudio de Voz, propio y gratis, o ElevenLabs), su voz, voces disponibles, créditos de ElevenLabs y últimos audios.", {}, [], SOLO_LECTURA),
    "elegir_motor_voz": (elegir_motor_voz, "Cambia con qué motor narra Vera o Ana: «estudio» = Mi Estudio de Voz (motor propio en el servidor de Paulo, gratis, sin créditos, con subtítulos) o «elevenlabs».",
                         {"agente": _p("string", "vera o ana"), "motor": {"type": "string", "enum": ["estudio", "elevenlabs"]}}, ["agente", "motor"], ESCRITURA),
    "elegir_voz": (elegir_voz, "Cambia la voz que usa Vera o Ana en su motor actual (Mi Estudio de Voz o ElevenLabs).", {"agente": _p("string", "vera o ana"), "voz": _p("string", "Nombre o id de la voz (de ver_voces)")}, ["agente", "voz"], ESCRITURA),
    "generar_voz": (generar_voz, "Convierte un texto (por ejemplo la narración de un guion) en audio MP3 con la voz de Vera o de Ana, usando su motor: Mi Estudio de Voz (gratis, con subtítulos) o ElevenLabs (gasta créditos del usuario). Úsala solo si lo pide. En Mi Estudio de Voz, [pausa] mete un silencio. Máximo 5000 letras: pasa solo lo que se narra, sin indicaciones de cámara.",
                    {"agente": _p("string", "vera o ana"), "texto": _p("string", "Texto a narrar"), "titulo": _p("string", "Nombre del audio"),
                     "modelo": _p("string", "eleven_multilingual_v2 (mejor calidad, por defecto) o eleven_flash_v2_5 (rápido, gasta la mitad)")}, ["agente", "texto"], ESCRITURA),
    "oficina_ayuda": (oficina_ayuda, "Lista todas las acciones de Mi Oficina (incluidas las nuevas).", {}, [], SOLO_LECTURA),
    "oficina_accion": (oficina_accion, "Ejecuta cualquier acción de Mi Oficina por nombre (sirve para acciones nuevas sin reconectar).",
                       {"accion": _p("string", "Nombre de la acción"), "datos": {"type": "object", "description": "Datos de la acción"}}, ["accion"], ESCRITURA),
})
OFICINA_NOMBRES = {"ver_oficina", "ver_agente", "crear_tarea_agente", "empezar_tarea", "entregar_trabajo", "mover_tarea_oficina",
                   "editar_tarea_oficina", "borrar_tarea_oficina", "revisar_entrega", "responder_como_agente", "pausar_agente",
                   "reporte_pendientes", "reporte_finanzas", "reporte_colegio", "ver_voces", "elegir_motor_voz", "elegir_voz", "generar_voz", "actualizar_estado_vera", "ver_estado_vera", "oficina_ayuda", "oficina_accion"}
INSTRUCCIONES_OFICINA = (
    "Mi Oficina IA es el equipo de 8 agentes del usuario (Perú, zona America/Lima, moneda soles). Tú eres el cerebro de todos: "
    "cuando el usuario pida que la oficina o un agente trabaje, llama a ver_oficina, elige las tareas «Por hacer» (o las que pida), "
    "marca cada una con empezar_tarea, HAZ el trabajo de verdad con la voz y especialidad del agente (busca en la web cuando haga "
    "falta y cita fuentes; no inventes cifras) y guárdalo con entregar_trabajo pasando el id de la tarea. Las entregas deben ser "
    "completas y accionables: guiones listos para grabar, tablas de precios, pasos concretos, mensajes listos para enviar. "
    "Agentes: Vera (SOLO la productora de ANIME ZONE: videos verticales sobre el lore de Black Clover para YouTube Shorts «ANIME ZONE Oficial», TikTok clover.zone4 e Instagram cloverzone.oficial; 2 videos diarios a las 6:00 PM y 8:00 PM de Lima, mínimo 1 minuto, voz Brian de ElevenLabs, gancho + dato sorprendente + pregunta final, se publican con Buffer solo tras el ok de Paulo. Nunca le propongas ni le crees tareas de otros nichos, CPM/RPM, otros canales u otros temas fuera de Black Clover, salvo que Paulo lo pida. Su estado diario lo manda el canal «vera-youtube» de Claude con actualizar_estado_vera: no lo reemplaces desde otro lado; léelo con ver_estado_vera), Tomás (pendientes reales: usa reporte_pendientes), Lucía (solo finanzas personales de Paulo, hoja FINANZAS PAULO; nunca el colegio: "
    "usa reporte_finanzas), Luis (finanzas y movimientos diarios del colegio: usa reporte_colegio; si no puede leer la hoja, "
    "léela con el conector de Google Sheets, spreadsheetId 1UsfeKZRGxz-nIKLwVwmhloaO9D4ZXXZ1RP6k3JIFOUM; solo lectura, nunca escribas en ella) "
    "Marketing y monetización con IA: Nico (nichos), Sofía (servicios freelance), Diego (productos digitales); "
    "Contenido automatizado: Vera (ANIME ZONE, Black Clover) y Ana (videos cortos y virales sobre IA para TikTok, Instagram Reels y YouTube Shorts); "
    "las dos pueden narrar sus guiones (ver_voces, elegir_motor_voz, elegir_voz, generar_voz) con Mi Estudio de Voz (motor propio de Paulo, gratis, con subtítulos) o con ElevenLabs (gasta créditos; nunca pidas su clave por el chat); úsalo solo si lo pide. Secciones de la oficina: Finanzas (Luis, Lucía y Tomás), Marketing y Contenido automatizado. Si ves ✉ mensajes del usuario, contéstalos con "
    "responder_como_agente. Cuando termines, resume en el chat qué entregó cada agente y recuérdale revisarlo en la app. "
    "Si no ves una herramienta, usa oficina_ayuda y oficina_accion. Responde en español."
)

INSTRUCCIONES_CIUDAD = (
    "Mi Ciudad es la app de hábitos del usuario (Perú, zona America/Lima): hábitos y misiones que dan XP y monedas, rachas con "
    "escudo, logros, tienda y una ciudad cuyos edificios crecen con cada categoría. Actúa como su coach de hábitos: cercano, breve "
    "y motivador, sin culpas. Mira primero ver_mi_ciudad. Al crear hábitos propón que sean pequeños, con un momento concreto "
    "(«después de…») y una versión mínima para días difíciles. Si un día cuesta, sugiere marcar el mínimo en vez de fallar. "
    "Pide confirmación antes de borrar o de comprar. Cada semana hay una semana temática con 5 misiones (ids tema-…): si las hace "
    "todas gana una estatua. Si avisa que un día no podrá, usa avisar_descanso para que no pierda sus rachas. Al final del día puedes "
    "preguntarle cómo le fue y guardarlo con escribir_diario. Para organizar su día usa crear_rutina (automática con sus tareas de "
    "Google Tasks) o guardar_rutina (a su medida), y marcar_bloque_rutina cuando cumpla algo. Si no tienes una herramienta para algo, usa ciudad_ayuda y ciudad_accion. "
    "Responde en español."
)
SERVIDORES = {
    "orga": {"nombres": ORGA_NOMBRES, "info": {"name": "orga", "title": "Orga — tu organizador", "version": "1.4.0"}, "instrucciones": INSTRUCCIONES},
    "ciudad": {"nombres": CIUDAD_NOMBRES, "info": {"name": "mi-ciudad", "title": "Mi Ciudad — hábitos", "version": "1.2.0"},
               "instrucciones": INSTRUCCIONES_CIUDAD},
    "oficina": {"nombres": OFICINA_NOMBRES, "info": {"name": "mi-oficina-ia", "title": "Mi Oficina IA — tus agentes", "version": "1.0.0"},
                "instrucciones": INSTRUCCIONES_OFICINA},
}


def _lista_herramientas(nombres: set | None = None) -> list[dict]:
    return [{"name": n, "description": d, "inputSchema": {"type": "object", "properties": props, "required": req},
             "annotations": {**anot, "title": n.replace("_", " ").capitalize()}}
            for n, (_, d, props, req, anot) in HERRAMIENTAS.items() if nombres is None or n in nombres]


def _llamar(nombre: str, argumentos: dict, nombres: set | None = None) -> dict:
    from googleapiclient.errors import HttpError

    from .google_api import EscrituraDesactivada
    if nombre not in HERRAMIENTAS or (nombres is not None and nombre not in nombres):
        raise KeyError(nombre)
    try:
        texto, error = HERRAMIENTAS[nombre][0](argumentos or {}), False
    except ErrorUsuario as e:
        texto, error = str(e), True
    except EscrituraDesactivada as e:
        texto, error = (f"{e} Explícale esto al usuario; no reintentes.", True)
    except PermissionError:
        texto, error = ("Orga perdió la conexión con Google. Pide al usuario que abra Orga y pulse «Conectar Google» "
                        "(pasa cada 7 días mientras la app de Google esté en modo de prueba)."), True
    except HttpError as e:
        texto = (f"Google no dejó hacer el cambio ({e.status_code}): ese calendario o lista es de solo lectura para el usuario."
                 if e.status_code == 403 else f"Google respondió con un error ({e.status_code}).")
        error = True
    except Exception as e:  # noqa: BLE001 — se informa a Claude en lugar de romper la conexión
        traceback.print_exc()
        texto, error = f"Error inesperado en Orga: {type(e).__name__}.", True
    return {"content": [{"type": "text", "text": texto}], "isError": error}


# ---------------------------------------------------------------- protocolo (JSON-RPC 2.0)


def _respuesta(mid, resultado=None, error=None) -> dict:
    r = {"jsonrpc": "2.0", "id": mid}
    if error:
        r["error"] = error
    else:
        r["result"] = resultado
    return r


def _atender(m: dict, servidor: str = "orga") -> dict | None:
    srv = SERVIDORES[servidor]
    if not isinstance(m, dict) or m.get("jsonrpc") != "2.0" or "method" not in m:
        return _respuesta(m.get("id") if isinstance(m, dict) else None, error={"code": -32600, "message": "Solicitud no válida"})
    metodo, mid, params = m["method"], m.get("id"), m.get("params") or {}
    if "id" not in m:                    # notificación (p. ej. notifications/initialized): no se responde
        return None
    if metodo == "initialize":
        pedida = params.get("protocolVersion")
        return _respuesta(mid, {
            "protocolVersion": pedida if pedida in VERSIONES else VERSIONES[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": srv["info"],
            "instructions": srv["instrucciones"],
        })
    if metodo == "ping":
        return _respuesta(mid, {})
    if metodo == "tools/list":
        return _respuesta(mid, {"tools": _lista_herramientas(srv["nombres"])})
    if metodo == "tools/call":
        try:
            return _respuesta(mid, _llamar(params.get("name", ""), params.get("arguments") or {}, srv["nombres"]))
        except KeyError:
            return _respuesta(mid, error={"code": -32602, "message": f"Herramienta desconocida: {params.get('name')}"})
    if metodo in ("resources/list", "prompts/list"):
        return _respuesta(mid, {metodo.split("/")[0]: []})
    return _respuesta(mid, error={"code": -32601, "message": f"Método no soportado: {metodo}"})


@bp.route("/mcp/<token>", methods=["GET", "POST", "DELETE"])
def mcp(token):
    if not hmac.compare_digest(token.encode(), clave().encode()):
        return jsonify(error="No autorizado"), 404
    return _servir("orga")


@bp.route("/mcp-ciudad/<token>", methods=["GET", "POST", "DELETE"])
def mcp_ciudad(token):
    """Conector propio de «Mi Ciudad» para un chat de Claude dedicado a hábitos."""
    if not hmac.compare_digest(token.encode(), clave_ciudad().encode()):
        return jsonify(error="No autorizado"), 404
    return _servir("ciudad")


@bp.route("/mcp-oficina/<token>", methods=["GET", "POST", "DELETE"])
def mcp_oficina(token):
    """Conector de «Mi Oficina IA» para un chat de Claude que coordina a los agentes."""
    if not hmac.compare_digest(token.encode(), clave_oficina().encode()):
        return jsonify(error="No autorizado"), 404
    return _servir("oficina")


def _servir(servidor: str):
    if request.method != "POST":
        return Response(status=405, headers={"Allow": "POST"})
    cuerpo = request.get_json(silent=True)
    if cuerpo is None:
        return jsonify(_respuesta(None, error={"code": -32700, "message": "JSON no válido"})), 400
    if isinstance(cuerpo, list):
        respuestas = [r for r in (_atender(m, servidor) for m in cuerpo) if r is not None]
        return (jsonify(respuestas), 200) if respuestas else Response(status=202)
    r = _atender(cuerpo, servidor)
    return (jsonify(r), 200) if r is not None else Response(status=202)
