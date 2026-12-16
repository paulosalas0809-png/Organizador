"""App web del Organizador: tu asistente de productividad, en el PC o en el celular.

Local:     py -m organizador.web          (abre http://localhost:8000)
Servidor:  gunicorn organizador.web:app
"""

from __future__ import annotations

import hmac
import json
import os
import re
import secrets
from datetime import date, datetime, timedelta
from functools import wraps

import anthropic
from flask import Flask, jsonify, redirect, render_template, request, session, url_for
from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.errors import HttpError
from werkzeug.middleware.proxy_fix import ProxyFix

from .config import cargar_config
from .google_api import SCOPES, EscrituraDesactivada, Google, Tarea, guardar_permisos, huecos_libres, leer_permisos
from .agente import Agente, ErrorIA, Metas, gemini_disponible, hablar, motivacion_del_dia, plan_con_gemini, transcribir
from .planificador import DIAS, construir_contexto, conversar, generar_plan, plan_sin_ia
from .estudio import ErrorEstudio, PlanEstudio
from .juego import ErrorJuego, Juego
from .rutina import TIPOS as TIPOS_RUTINA, ErrorRutina, Rutinas, armar as armar_rutina
from .oficina import ErrorOficina, Oficina, reporte_pendientes
from .voces import ErrorVoz, Voces
from .estudio_voz import ErrorEstudio as ErrorEstudioVoz, EstudioVoz

EN_SERVIDOR = bool(os.getenv("RAILWAY_ENVIRONMENT") or os.getenv("EN_SERVIDOR"))
if not EN_SERVIDOR:
    # En tu PC la app corre en http://localhost, sin https.
    os.environ.setdefault("OAUTHLIB_INSECURE_TRANSPORT", "1")
os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")

cfg = cargar_config()
cfg.carpeta_datos.mkdir(parents=True, exist_ok=True)
ARCHIVO_TOKEN = cfg.carpeta_datos / "google_token.json"
metas = Metas(cfg.carpeta_datos)
estudio = PlanEstudio(cfg.carpeta_datos)
juego = Juego(cfg.carpeta_datos)

TIPOS_AGENDABLES = {"tarea", "enfoque", "rutina"}
ICONOS = {"tarea": "✅", "evento": "📅", "descanso": "☕", "enfoque": "🎯", "rutina": "🔁"}


def _clave_secreta() -> str:
    if os.getenv("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    archivo = cfg.carpeta_datos / "secret_key"
    if not archivo.exists():
        archivo.write_text(secrets.token_hex(32))
    return archivo.read_text().strip()


app = Flask(__name__)
app.wsgi_app = ProxyFix(app.wsgi_app, x_proto=1, x_host=1)
app.config.update(
    SECRET_KEY=_clave_secreta(),
    PERMANENT_SESSION_LIFETIME=timedelta(days=90),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=EN_SERVIDOR,
    MAX_CONTENT_LENGTH=12 * 1024 * 1024,  # imágenes para el agente
)


# ---------------------------------------------------------------- utilidades


def ahora() -> datetime:
    return datetime.now(cfg.zona)


def claude_disponible() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY", "").strip())


def ia_disponible() -> bool:
    return gemini_disponible() or claude_disponible()


def config_cliente_google() -> dict | None:
    # .strip() por si al copiar quedaron espacios o saltos de línea invisibles
    cid = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    secreto = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
    if cid and secreto:
        return {
            "web": {
                "client_id": cid,
                "client_secret": secreto,
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
            }
        }
    if cfg.archivo_credenciales.exists():
        datos = json.loads(cfg.archivo_credenciales.read_text())
        if "web" in datos:
            return datos
    return None


def credenciales_google() -> Credentials | None:
    if not ARCHIVO_TOKEN.exists():
        return None
    creds = Credentials.from_authorized_user_file(str(ARCHIVO_TOKEN), SCOPES)
    if not creds.valid:
        if not (creds.expired and creds.refresh_token):
            return None
        try:
            creds.refresh(Request())
        except RefreshError:
            return None
        ARCHIVO_TOKEN.write_text(creds.to_json())
    return creds


def google() -> Google:
    creds = credenciales_google()
    if creds is None:
        raise PermissionError("google_desconectado")
    return Google(cfg, creds)


def ordenar(tareas: list[Tarea]) -> list[Tarea]:
    return sorted(tareas, key=lambda t: (t.vence is None, t.vence or date.max, t.titulo.lower()))


def archivo_plan(dia: date):
    return cfg.carpeta_datos / f"plan-{dia.isoformat()}.json"


def archivo_agenda(dia: date):
    return cfg.carpeta_datos / f"agenda-{dia.isoformat()}.json"


def agenda_cumplida(dia: date) -> set[str]:
    """Ids de los eventos de ese día que marcaste como cumplidos."""
    if archivo_agenda(dia).exists():
        return set(json.loads(archivo_agenda(dia).read_text()))
    return set()


def requiere_login(f):
    @wraps(f)
    def envoltura(*a, **kw):
        if not session.get("ok"):
            if request.path.startswith("/api/"):
                return jsonify(error="Sesión cerrada, vuelve a entrar."), 401
            return redirect(url_for("ciudad_entrar" if request.path.startswith("/ciudad") else
                                    "oficina_entrar" if request.path.startswith("/oficina") else
                                    "voz_entrar" if request.path.startswith("/voz") else "login"))
        try:
            return f(*a, **kw)
        except PermissionError:
            return jsonify(error="Conecta tu cuenta de Google.", google_desconectado=True), 409
        except HttpError as e:
            return jsonify(error=f"Google respondió con un error ({e.status_code})."), 502
        except anthropic.AuthenticationError:
            return jsonify(error="La clave de Claude (ANTHROPIC_API_KEY) no es válida."), 502
        except anthropic.RateLimitError:
            return jsonify(error="Claude está ocupado, intenta en un minuto."), 503
        except anthropic.APIStatusError as e:
            return jsonify(error=f"Error de Claude ({e.status_code})."), 502
        except anthropic.APIConnectionError:
            return jsonify(error="No pude conectarme con Claude."), 502
        except ErrorIA as e:
            return jsonify(error=str(e)), 503
        except EscrituraDesactivada as e:
            return jsonify(error=str(e), escritura_desactivada=e.servicio), 403
        except RuntimeError as e:
            return jsonify(error=str(e)), 502

    return envoltura


def datos_del_dia(g: Google, dia):
    eventos = g.eventos_del_dia(dia)
    tareas = ordenar(g.tareas_pendientes())
    return eventos, tareas


# ---------------------------------------------------------------- login


@app.route("/entrar", methods=["GET", "POST"])
def login():
    clave = os.getenv("APP_PASSWORD", "").strip()
    error = None
    if not clave:
        error = "Falta configurar APP_PASSWORD en el servidor."
    elif request.method == "POST":
        if hmac.compare_digest(request.form.get("clave", "").strip(), clave):
            session.permanent = True
            session["ok"] = True
            return redirect(url_for("inicio"))
        error = "Contraseña incorrecta."
    return render_template("entrar.html", error=error)


# ---------------------------------------------------------------- Mi Ciudad (app aparte, misma contraseña)

APP_CIUDAD = {"titulo": "Mi Ciudad", "lema": "Hábitos, misiones y una ciudad que crece contigo", "icono": "ciudad/icono.svg",
              "manifest": "/ciudad/manifest.webmanifest", "color": "#065f46", "clase": "mc", "css": "ciudad/app.css"}


@app.route("/ciudad/entrar", methods=["GET", "POST"])
def ciudad_entrar():
    clave = os.getenv("APP_PASSWORD", "").strip()
    error = None
    if not clave:
        error = "Falta configurar APP_PASSWORD en el servidor."
    elif request.method == "POST":
        if hmac.compare_digest(request.form.get("clave", "").strip(), clave):
            session.permanent = True
            session["ok"] = True
            return redirect(url_for("ciudad"))
        error = "Contraseña incorrecta."
    return render_template("entrar.html", error=error, app_info=APP_CIUDAD)


@app.route("/ciudad")
@requiere_login
def ciudad():
    return render_template("ciudad.html")


@app.route("/ciudad/salir")
def ciudad_salir():
    session.clear()
    return redirect(url_for("ciudad_entrar"))


@app.route("/ciudad/manifest.webmanifest")
def ciudad_manifest():
    r = app.send_static_file("ciudad/manifest.webmanifest")
    r.mimetype = "application/manifest+json"
    return r


# ---------------------------------------------------------------- Mi Oficina IA (app aparte, misma contraseña)

APP_OFICINA = {"titulo": "Mi Oficina IA", "lema": "Tus 8 agentes de IA trabajando para ti", "icono": "oficina/icono.svg",
               "manifest": "/oficina/manifest.webmanifest", "color": "#1e1b4b", "clase": "of", "css": "oficina/oficina.css"}


@app.route("/oficina/entrar", methods=["GET", "POST"])
def oficina_entrar():
    clave = os.getenv("APP_PASSWORD", "").strip()
    error = None
    if not clave:
        error = "Falta configurar APP_PASSWORD en el servidor."
    elif request.method == "POST":
        if hmac.compare_digest(request.form.get("clave", "").strip(), clave):
            session.permanent = True
            session["ok"] = True
            return redirect(url_for("oficina_app"))
        error = "Contraseña incorrecta."
    return render_template("entrar.html", error=error, app_info=APP_OFICINA)


@app.route("/oficina")
@requiere_login
def oficina_app():
    return render_template("oficina.html")


@app.route("/oficina/salir")
def oficina_salir():
    session.clear()
    return redirect(url_for("oficina_entrar"))


@app.route("/oficina/manifest.webmanifest")
def oficina_manifest():
    r = app.send_static_file("oficina/manifest.webmanifest")
    r.mimetype = "application/manifest+json"
    return r


# ---------------------------------------------------------------- Mi Estudio de Voz (app aparte, misma contraseña)

APP_VOZ = {"titulo": "Mi Estudio de Voz", "lema": "Tu propio estudio de voces, sin depender de nadie", "icono": "voz/icono.svg",
           "manifest": "/voz/manifest.webmanifest", "color": "#2a1035", "clase": "ev", "css": "voz/voz.css"}


@app.route("/voz/entrar", methods=["GET", "POST"])
def voz_entrar():
    clave = os.getenv("APP_PASSWORD", "").strip()
    error = None
    if not clave:
        error = "Falta configurar APP_PASSWORD en el servidor."
    elif request.method == "POST":
        if hmac.compare_digest(request.form.get("clave", "").strip(), clave):
            session.permanent = True
            session["ok"] = True
            return redirect(url_for("voz"))
        error = "Contraseña incorrecta."
    return render_template("entrar.html", error=error, app_info=APP_VOZ)


@app.route("/voz")
@requiere_login
def voz():
    return render_template("voz.html")


@app.route("/voz/salir")
def voz_salir():
    session.clear()
    return redirect(url_for("voz_entrar"))


@app.route("/voz/manifest.webmanifest")
def voz_manifest():
    r = app.send_static_file("voz/manifest.webmanifest")
    r.mimetype = "application/manifest+json"
    return r


@app.route("/salir")
def salir():
    session.clear()
    return redirect(url_for("login"))


# ---------------------------------------------------------------- Google OAuth


@app.route("/google/conectar")
@requiere_login
def google_conectar():
    cliente = config_cliente_google()
    if cliente is None:
        return "Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en la configuración.", 500
    flow = Flow.from_client_config(cliente, SCOPES, redirect_uri=url_for("google_callback", _external=True))
    url, estado = flow.authorization_url(access_type="offline", prompt="consent", include_granted_scopes="true")
    session.pop("oauth_destino", None)
    session["oauth_estado"] = estado
    session["oauth_verificador"] = flow.code_verifier
    return redirect(url)


COLEGIO_SCOPES = ["https://www.googleapis.com/auth/spreadsheets", "openid", "https://www.googleapis.com/auth/userinfo.email"]


@app.route("/colegio/google/conectar")
def colegio_google_conectar():
    """ColegioFinanzas: Dirección autoriza una vez que el servidor escriba en el Google Sheets del colegio."""
    if not session.get("cf_admin"):
        return redirect("/colegio")
    cliente = config_cliente_google()
    if cliente is None:
        return "Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en la configuración.", 500
    flow = Flow.from_client_config(cliente, COLEGIO_SCOPES, redirect_uri=url_for("google_callback", _external=True))
    url, estado = flow.authorization_url(access_type="offline", prompt="consent select_account")
    session.update(oauth_estado=estado, oauth_verificador=flow.code_verifier, oauth_destino="colegio")
    return redirect(url)


def _colegio_callback():
    cliente = config_cliente_google()
    flow = Flow.from_client_config(cliente, COLEGIO_SCOPES, state=session.pop("oauth_estado", None),
                                   redirect_uri=url_for("google_callback", _external=True),
                                   code_verifier=session.pop("oauth_verificador", None), autogenerate_code_verifier=False)
    try:
        flow.fetch_token(authorization_response=request.url)
    except Exception as e:
        app.logger.warning("Error conectando Google (colegio): %s", e)
        return redirect("/colegio?google=error")
    cuenta = ""
    try:
        import base64
        carga = flow.oauth2session.token.get("id_token", "").split(".")[1]
        cuenta = json.loads(base64.urlsafe_b64decode(carga + "=" * (-len(carga) % 4))).get("email", "")
    except Exception:
        pass
    colegio_guardar_conexion(flow.credentials.to_json(), cuenta)
    return redirect("/colegio?google=ok")


@app.route("/google/callback")
def google_callback():
    if session.get("oauth_destino") == "colegio":
        session.pop("oauth_destino", None)
        if not session.get("cf_admin"):
            return redirect("/colegio")
        return _colegio_callback()
    if not session.get("ok"):
        return redirect(url_for("login"))
    cliente = config_cliente_google()
    flow = Flow.from_client_config(
        cliente,
        SCOPES,
        state=session.pop("oauth_estado", None),
        redirect_uri=url_for("google_callback", _external=True),
        code_verifier=session.pop("oauth_verificador", None),
        autogenerate_code_verifier=False,
    )
    try:
        flow.fetch_token(authorization_response=request.url)
    except Exception as e:  # errores de OAuth: secreto incorrecto, permiso cancelado, etc.
        app.logger.warning("Error conectando Google: %s", e)
        mensaje = str(e)
        if "client secret" in mensaje:
            mensaje = "El GOOGLE_CLIENT_SECRET no es correcto. Revísalo en Railway."
        elif "access_denied" in mensaje:
            mensaje = "Cancelaste el permiso o tu cuenta no está como usuario de prueba."
        return render_template("entrar.html", error=f"No pude conectar Google: {mensaje}"), 400
    ARCHIVO_TOKEN.write_text(flow.credentials.to_json())
    return redirect(url_for("inicio"))


# ---------------------------------------------------------------- páginas


@app.route("/")
@requiere_login
def inicio():
    return render_template("index.html")


from .colegio import bp as colegio_bp  # noqa: E402
from .colegio import guardar_conexion_google as colegio_guardar_conexion  # noqa: E402

app.register_blueprint(colegio_bp)


@app.after_request
def _cache_assets_colegio(r):
    # Los archivos compilados llevan su versión en el nombre: el celular puede guardarlos y abrir al instante
    if request.path.startswith("/static/colegio/assets/") and r.status_code == 200:
        r.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return r


@app.route("/colegio")
def colegio():
    """ColegioFinanzas OS: la app React compilada (colegiofinanzas/ -> static/colegio/)."""
    r = app.send_static_file("colegio/index.html")
    r.headers["Cache-Control"] = "no-cache"           # el celular siempre pide la versión publicada más reciente
    return r


@app.route("/manifest.webmanifest")
def manifest():
    return app.send_static_file("manifest.webmanifest")


# ---------------------------------------------------------------- API


@app.get("/api/hoy")
@requiere_login
def api_hoy():
    momento = ahora()
    dia = momento.date()
    base = {
        "fecha": f"{DIAS[dia.weekday()].capitalize()} {dia.day} de "
        + ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
           "septiembre", "octubre", "noviembre", "diciembre"][dia.month - 1],
        "hora": momento.strftime("%H:%M"),
        "nombre": os.getenv("NOMBRE", "").strip(),
        "hoy_iso": dia.isoformat(),
        "ia": ia_disponible(),
        "agente": gemini_disponible(),
        "google": False,
        "permisos": leer_permisos(cfg),
    }
    creds = credenciales_google()
    if creds is None:
        return jsonify(base)
    # Tres consultas a Google a la vez (cada una con su propia conexión) y los eventos
    # de los próximos 31 días en una sola lectura, de la que salen hoy, la semana y los próximos.
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=3) as hilos:
        f_eventos = hilos.submit(lambda: Google(cfg, creds).eventos_entre(dia, dia + timedelta(days=31)))
        f_tareas = hilos.submit(lambda: Google(cfg, creds).tareas_pendientes())
        f_hechas = hilos.submit(lambda: Google(cfg, creds).tareas_completadas_hoy(dia))
        todos, tareas, completadas = f_eventos.result(), ordenar(f_tareas.result()), f_hechas.result()
    fin_hoy = datetime.combine(dia + timedelta(days=1), datetime.min.time(), cfg.zona)
    eventos = [e for e in todos if e.inicio < fin_hoy]
    cumplidos = agenda_cumplida(dia)
    plan = None
    if archivo_plan(dia).exists():
        plan = json.loads(archivo_plan(dia).read_text())
    base.update(
        google=True,
        eventos=[
            {
                "id": e.id,
                "hecho": e.id in cumplidos,
                "titulo": e.titulo,
                "inicio": e.inicio.strftime("%H:%M"),
                "fin": e.fin.strftime("%H:%M"),
                "todo_el_dia": e.todo_el_dia,
                "organizador": e.creado_por_organizador,
                "calendario": e.calendario,
            }
            for e in eventos
        ],
        proximos=[
            {
                "titulo": e.titulo,
                "fecha": e.inicio.date().isoformat(),
                "hora": "" if e.todo_el_dia else e.inicio.strftime("%H:%M"),
                "dias": (e.inicio.date() - dia).days,
                "calendario": e.calendario,
            }
            for e in todos
            if e.inicio >= fin_hoy and not e.creado_por_organizador
        ][:40],
        tareas=[
            {
                "id": t.id,
                "lista_id": t.lista_id,
                "titulo": t.titulo,
                "lista": t.lista,
                "notas": t.notas,
                "vence": t.vence.isoformat() if t.vence else None,
                "estado": (
                    "sin_fecha" if t.vence is None
                    else "vencida" if t.vence < dia
                    else "hoy" if t.vence == dia
                    else "futura"
                ),
            }
            for t in tareas
        ],
        completadas=completadas,
        plan=plan,
        plan_manana=json.loads(archivo_plan(dia + timedelta(days=1)).read_text()) if archivo_plan(dia + timedelta(days=1)).exists() else None,
        horario={"inicio": cfg.hora_inicio.strftime("%H:%M"), "fin": cfg.hora_fin.strftime("%H:%M")},
        metas=metas.listar(),
        semana=_semana(todos, dia, tareas),
    )
    return jsonify(base)


def _semana(todos: list, dia: date, tareas: list[Tarea]) -> list[dict]:
    """Carga de los próximos 7 días: horas ocupadas, eventos y tareas que vencen."""
    semana = []
    for i in range(7):
        d = dia + timedelta(days=i)
        ini_d = datetime.combine(d, datetime.min.time(), cfg.zona)
        fin_d = ini_d + timedelta(days=1)
        eventos = [e for e in todos if e.inicio < fin_d and e.fin > ini_d]
        minutos = sum(
            (min(e.fin, fin_d) - max(e.inicio, ini_d)).total_seconds() / 60 for e in eventos if not e.todo_el_dia
        )
        semana.append({
            "fecha": d.isoformat(),
            "horas": round(max(minutos, 0) / 60, 1),
            "eventos": len(eventos),
            "tareas": sum(1 for t in tareas if t.vence == d),
        })
    return semana


def _hora_valida(texto, defecto):
    try:
        return datetime.strptime(str(texto), "%H:%M").time()
    except ValueError:
        return defecto


@app.get("/api/estudio")
@requiere_login
def api_estudio():
    return jsonify(hoy=ahora().date().isoformat(), **estudio.cargar())


@app.post("/api/estudio/bloques/<bloque_id>")
@requiere_login
def api_estudio_marcar(bloque_id):
    try:
        antes, b = estudio.editar_bloque(bloque_id, {"hecho": bool((request.json or {}).get("hecho", True))})
    except ErrorEstudio as e:
        return jsonify(error=str(e)), 404
    premio = None
    if b.get("hecho") and not antes.get("hecho") and b.get("tipo", "estudio") == "estudio":
        premio = juego.actividad("estudio", b["id"], ahora().date(), b.get("titulo", ""), PlanEstudio.minutos(b))
    return jsonify(hoy=ahora().date().isoformat(), premio=premio, **estudio.cargar())


@app.post("/api/estudio/cursos")
@requiere_login
def api_estudio_curso():
    """Crea o actualiza un curso de la pestaña «Estudio de cursos» (nombre, nivel, meta semanal)."""
    d = request.json or {}
    datos = {"nombre": d.get("nombre", ""), "tipo": "curso"}
    for k in ("nivel", "meta_semanal", "corto", "prioridad"):
        if k in d and d[k] not in (None, ""):
            datos[k] = d[k]
    try:
        estudio.guardar_materia(datos)
    except ErrorEstudio as e:
        return jsonify(error=str(e)), 400
    return jsonify(hoy=ahora().date().isoformat(), **estudio.cargar())


@app.post("/api/estudio/sesion")
@requiere_login
def api_estudio_sesion():
    """Registra una sesión ya hecha de un curso (termina ahora)."""
    d = request.json or {}
    try:
        b = estudio.registrar_sesion(d.get("materia", ""), d.get("minutos"), ahora(), d.get("titulo", ""))
    except ErrorEstudio as e:
        return jsonify(error=str(e)), 400
    premio = juego.actividad("estudio", b["id"], ahora().date(), b.get("titulo", ""), PlanEstudio.minutos(b))
    return jsonify(hoy=ahora().date().isoformat(), premio=premio, **estudio.cargar())


@app.delete("/api/estudio/bloques/<bloque_id>")
@requiere_login
def api_estudio_borrar(bloque_id):
    try:
        quitados = estudio.borrar_bloques(ids=[bloque_id])
    except ErrorEstudio as e:
        return jsonify(error=str(e)), 404
    aviso = ""
    for b in quitados:
        if b.get("evento_id"):
            try:
                google().borrar_evento_organizador(b["evento_id"])
            except (PermissionError, EscrituraDesactivada, HttpError):
                aviso = "Se quitó de Orga, pero sigue en tu Google Calendar (los cambios en Calendar están desactivados o Google no respondió)."
    return jsonify(hoy=ahora().date().isoformat(), aviso=aviso, **estudio.cargar())


# ---------------------------------------------------------------- Mi ciudad (hábitos y juego)


def _juego(fn):
    """Ejecuta un cambio del juego y devuelve el premio y el estado nuevo."""
    try:
        res = fn()
    except (ErrorJuego, ValueError) as e:
        return jsonify(error=str(e) if isinstance(e, ErrorJuego) else "Dato no válido."), 400
    return jsonify(res=res, estado=juego.estado(ahora()))


@app.get("/api/juego")
@requiere_login
def api_juego():
    return jsonify(juego.estado(ahora()))


@app.post("/api/juego/habitos")
@requiere_login
def api_juego_habito():
    d = request.json or {}
    return _juego(lambda: juego.guardar_habito(d, ahora().date())[0])


@app.delete("/api/juego/habitos/<habito_id>")
@requiere_login
def api_juego_habito_borrar(habito_id):
    return _juego(lambda: juego.borrar_habito(habito_id))


@app.post("/api/juego/habitos/<habito_id>/marcar")
@requiere_login
def api_juego_marcar(habito_id):
    d = request.json or {}
    return _juego(lambda: juego.marcar_habito(habito_id, ahora().date(), d.get("dia"), d.get("modo", "completo"), bool(d.get("deshacer"))))


@app.post("/api/juego/misiones")
@requiere_login
def api_juego_mision():
    d = request.json or {}
    return _juego(lambda: juego.crear_mision(d, ahora().date()))


@app.post("/api/juego/misiones/<mision_id>/completar")
@requiere_login
def api_juego_mision_completar(mision_id):
    return _juego(lambda: juego.completar_mision(mision_id, ahora().date()))


@app.delete("/api/juego/misiones/<mision_id>")
@requiere_login
def api_juego_mision_borrar(mision_id):
    return _juego(lambda: juego.borrar_mision(mision_id))


@app.post("/api/juego/pildora")
@requiere_login
def api_juego_pildora():
    return _juego(lambda: juego.leer_pildora(ahora().date()))


@app.post("/api/juego/quiz")
@requiere_login
def api_juego_quiz():
    respuestas = (request.json or {}).get("respuestas") or []
    return _juego(lambda: juego.responder_quiz(ahora().date(), respuestas if isinstance(respuestas, list) else []))


@app.post("/api/juego/comprar")
@requiere_login
def api_juego_comprar():
    return _juego(lambda: juego.comprar(str((request.json or {}).get("item") or ""), ahora().date()))


@app.post("/api/juego/recompensas")
@requiere_login
def api_juego_recompensa():
    d = request.json or {}
    return _juego(lambda: juego.guardar_recompensa(d.get("nombre"), d.get("costo")))


@app.delete("/api/juego/recompensas/<recompensa_id>")
@requiere_login
def api_juego_recompensa_borrar(recompensa_id):
    return _juego(lambda: juego.borrar_recompensa(recompensa_id))


@app.post("/api/juego/descanso")
@requiere_login
def api_juego_descanso():
    d = request.json or {}
    return _juego(lambda: juego.avisar_descanso(d.get("fecha"), ahora().date(), bool(d.get("quitar"))))


@app.post("/api/juego/diario")
@requiere_login
def api_juego_diario():
    d = request.json or {}
    return _juego(lambda: juego.guardar_reflexion(ahora().date(), d.get("animo"), d.get("texto", "")))


@app.post("/api/juego/adviento")
@requiere_login
def api_juego_adviento():
    return _juego(lambda: juego.abrir_adviento(ahora().date(), (request.json or {}).get("dia")))


@app.post("/api/juego/ajustes")
@requiere_login
def api_juego_ajustes():
    return _juego(lambda: juego.ajustes(request.json or {}))


@app.post("/api/juego/habitos/<habito_id>/cantidad")
@requiere_login
def api_juego_cantidad(habito_id):
    d = request.json or {}
    return _juego(lambda: juego.registrar_cantidad(habito_id, ahora().date(), d.get("cantidad"), d.get("sumar", True) is not False, d.get("dia")))


@app.post("/api/juego/habitos/<habito_id>/recaida")
@requiere_login
def api_juego_recaida(habito_id):
    return _juego(lambda: juego.recaida(habito_id, ahora().date(), bool((request.json or {}).get("deshacer"))))


# ---------------------------------------------------------------- rutina del día (Mi Ciudad)

rutinas = Rutinas(cfg.carpeta_datos)


def fecha_rutina(valor) -> date:
    hoy = ahora().date()
    t = str(valor or "").strip().lower()
    if t in ("", "hoy"):
        return hoy
    if t in ("manana", "mañana"):
        return hoy + timedelta(days=1)
    try:
        d = date.fromisoformat(t)
    except ValueError:
        raise ErrorRutina("La fecha debe ser «hoy», «mañana» o AAAA-MM-DD.") from None
    if not hoy - timedelta(days=7) <= d <= hoy + timedelta(days=14):
        raise ErrorRutina("La rutina se arma para hoy o hasta 14 días adelante.")
    return d


def rutina_crear(dia: date, opciones: dict) -> dict:
    """Arma la rutina con las tareas de Google Tasks, los eventos y los hábitos de ese día."""
    tareas, eventos, aviso = [], [], ""
    try:
        g = google()
        tareas = g.tareas_pendientes()
        eventos = g.eventos_del_dia(dia)
    except PermissionError:
        aviso = "Orga no está conectado a Google: armé la rutina solo con tus hábitos. Conéctalo en Orga para sumar tus tareas."
    except (HttpError, RefreshError, OSError):
        aviso = "No pude leer Google ahora: armé la rutina solo con tus hábitos."
    r = armar_rutina(dia, ahora(), tareas, eventos, juego.habitos_para(dia, ahora().date()), opciones)
    if aviso:
        r["aviso"] = aviso
    return rutinas.guardar(dia, r, "auto")


def rutina_marcar(dia: date, bloque_id: str, hecho: bool = True) -> dict:
    """Marca un bloque. Si es una tarea, la completa en Google Tasks; si es un hábito, lo marca en Mi Ciudad."""
    hoy = ahora().date()
    if dia > hoy and hecho:
        raise ErrorRutina("No puedes cumplir bloques de un día que aún no llega.")
    r, b = rutinas.marcar(dia, bloque_id, hecho)
    res = {"xp": 0, "monedas": 0, "logros": [], "mensaje": ("Bloque cumplido: " if hecho else "Bloque desmarcado: ") + b["titulo"]}
    if b["tipo"] == "tarea" and b.get("ref") and ":" in b["ref"]:
        lista_id, tarea_id = b["ref"].split(":", 1)
        try:
            g = google()
            (g.completar_tarea_id if hecho else g.reabrir_tarea)(lista_id, tarea_id)
            res["mensaje"] += " (también en Google Tasks)."
        except EscrituraDesactivada:
            res["mensaje"] += " (Google Tasks está bloqueado con el candado: no la cambié allá)."
        except (PermissionError, HttpError, RefreshError, OSError):
            res["mensaje"] += " (no pude cambiarla en Google Tasks ahora)."
        if hecho:
            res = {**(juego.actividad("tarea", b["ref"], hoy, b["titulo"]) or res), "mensaje": res["mensaje"]}
    elif b["tipo"] == "habito" and b.get("ref") and dia >= hoy - timedelta(days=1):
        try:
            m = juego.marcar_habito(b["ref"], hoy, dia.isoformat(), "completo", deshacer=not hecho)
            res = {**m, "mensaje": res["mensaje"] + ". " + m.get("mensaje", "")}
        except ErrorJuego:
            pass
    if hecho and Rutinas.avance(r)["completa"] and dia <= hoy:
        extra = juego.premio_rutina(hoy, dia.isoformat())
        if extra:
            res["xp"] = res.get("xp", 0) + extra["xp"]
            res["monedas"] = res.get("monedas", 0) + extra["monedas"]
            res["logros"] = res.get("logros", []) + extra.get("logros", [])
            res["rutina_completa"] = True
            res["mensaje"] += " ¡Rutina del día cumplida! +40 XP y +25 monedas."
    return res


def rutina_calendario(dia: date) -> str:
    r = rutinas.del_dia(dia)
    if not r:
        raise ErrorRutina("No hay rutina para ese día.")
    g = google()
    for eid in r.get("calendario", []):
        try:
            g.borrar_evento_organizador(eid)
        except (HttpError, EscrituraDesactivada):
            pass
    ids = []
    for b in r["bloques"]:
        if b["tipo"] in ("evento", "comida"):
            continue
        ini = datetime.combine(dia, datetime.strptime(b["inicio"], "%H:%M").time(), cfg.zona)
        fin = datetime.combine(dia, datetime.strptime(b["fin"], "%H:%M").time(), cfg.zona)
        ids.append(g.crear_bloque(f"{TIPOS_RUTINA.get(b['tipo'], '')} {b['titulo']}".strip(), ini, fin, "Rutina de Mi Ciudad"))
    rutinas.poner_calendario_ids(dia, ids)
    return f"Puse {len(ids)} bloques de la rutina en tu Google Calendar."


def _vista_rutina(dia: date) -> dict:
    r = rutinas.del_dia(dia)
    return {"fecha": dia.isoformat(), "rutina": r, "avance": Rutinas.avance(r), "hoy": ahora().date().isoformat(),
            "hora": ahora().strftime("%H:%M"), "permisos": leer_permisos(cfg), "google": credenciales_google() is not None}


def _rutina(fn, dia: date):
    try:
        res = fn()
    except (ErrorRutina, ErrorJuego) as e:
        return jsonify(error=str(e)), 400
    except EscrituraDesactivada as e:
        return jsonify(error=str(e)), 403
    except PermissionError:
        return jsonify(error="Orga no está conectado a Google. Conéctalo desde Orga."), 400
    return jsonify(res=res, vista=_vista_rutina(dia), estado=juego.estado(ahora()))


@app.get("/api/rutina")
@requiere_login
def api_rutina():
    try:
        return jsonify(_vista_rutina(fecha_rutina(request.args.get("fecha"))))
    except ErrorRutina as e:
        return jsonify(error=str(e)), 400


@app.post("/api/rutina/crear")
@requiere_login
def api_rutina_crear():
    d = request.json or {}
    try:
        dia = fecha_rutina(d.get("fecha"))
    except ErrorRutina as e:
        return jsonify(error=str(e)), 400
    return _rutina(lambda: rutina_crear(dia, d), dia)


@app.post("/api/rutina/bloque")
@requiere_login
def api_rutina_bloque():
    d = request.json or {}
    try:
        dia = fecha_rutina(d.get("fecha"))
    except ErrorRutina as e:
        return jsonify(error=str(e)), 400
    if d.get("quitar"):
        return _rutina(lambda: rutinas.quitar(dia, str(d.get("id") or "")) and {"mensaje": "Bloque quitado."}, dia)
    return _rutina(lambda: rutina_marcar(dia, str(d.get("id") or ""), d.get("hecho", True) is not False), dia)


@app.post("/api/rutina/calendario")
@requiere_login
def api_rutina_calendario():
    d = request.json or {}
    try:
        dia = fecha_rutina(d.get("fecha"))
    except ErrorRutina as e:
        return jsonify(error=str(e)), 400
    return _rutina(lambda: {"mensaje": rutina_calendario(dia)}, dia)


@app.post("/api/rutina/borrar")
@requiere_login
def api_rutina_borrar():
    d = request.json or {}
    try:
        dia = fecha_rutina(d.get("fecha"))
    except ErrorRutina as e:
        return jsonify(error=str(e)), 400
    return _rutina(lambda: rutinas.borrar(dia) and {"mensaje": "Rutina borrada."} or {"mensaje": "No había rutina."}, dia)


@app.post("/api/juego/enfoque")
@requiere_login
def api_juego_enfoque():
    """Un bloque de enfoque (pomodoro) terminado en la sección «Enfoque»."""
    premio = juego.actividad("enfoque", ahora().strftime("%Y-%m-%dT%H:%M"), ahora().date())
    return jsonify(premio=premio)


@app.get("/api/permisos")
@requiere_login
def api_permisos():
    return jsonify(permisos=leer_permisos(cfg))


@app.post("/api/permisos")
@requiere_login
def api_permisos_guardar():
    return jsonify(permisos=guardar_permisos(cfg, request.json or {}))


@app.post("/api/plan")
@requiere_login
def api_plan():
    """Genera el horario de hoy o de mañana dentro del tiempo disponible que indique el usuario."""
    import dataclasses

    datos = request.json or {}
    nota = str(datos.get("nota", ""))[:500]
    momento = ahora()
    manana = datos.get("dia") == "manana"
    dia = momento.date() + timedelta(days=1 if manana else 0)
    desde = _hora_valida(datos.get("desde"), cfg.hora_inicio)
    hasta = _hora_valida(datos.get("hasta"), cfg.hora_fin)
    if hasta <= desde:
        return jsonify(error="La hora de fin debe ser posterior a la de inicio."), 400
    ventana = dataclasses.replace(cfg, hora_inicio=desde, hora_fin=hasta)
    deberes = [str(d).strip()[:200] for d in (datos.get("deberes") or []) if str(d).strip()][:25]

    g = google()
    eventos, tareas = datos_del_dia(g, dia)
    if deberes and datos.get("guardar") and leer_permisos(cfg)["tasks"]:
        existentes = {t.titulo.lower() for t in tareas}
        for d in deberes:
            if d.lower() not in existentes:
                g.crear_tarea(d, vence=dia)
        tareas = ordenar(g.tareas_pendientes())
    else:
        # Deberes escritos a mano: cuentan como tareas de ese día, primero en la lista
        tareas = [Tarea(id="", lista_id="", lista="Deberes del día", titulo=d, notas="", vence=dia) for d in deberes] + tareas

    huecos = huecos_libres(eventos, dia, ventana, desde=None if manana else momento)
    if not huecos:
        return jsonify(error="No queda tiempo libre en ese horario. Amplía la hora de fin o elige mañana."), 400
    libre = int(sum((b - a).total_seconds() for a, b in huecos) // 60)
    pedido = (
        f"Solo dispongo de {desde:%H:%M} a {hasta:%H:%M} ({libre} minutos libres en total). No pongas nada fuera de ese "
        "horario. Si no cabe todo, deja lo menos urgente para otro día."
        + (" Mis deberes del día son obligatorios: van primero." if deberes else "")
        + (f" Además: {nota}" if nota else "")
    )
    if gemini_disponible():
        contexto = construir_contexto(dia, momento, eventos, tareas, huecos, ventana, pedido)
        plan = plan_con_gemini(contexto, metas.listar()).model_dump()
    elif claude_disponible():
        contexto = construir_contexto(dia, momento, eventos, tareas, huecos, ventana, pedido)
        plan = generar_plan(contexto).model_dump()
    else:
        plan = plan_sin_ia(dia, eventos, tareas, huecos).model_dump()
    for b in plan["bloques"]:
        n = b.get("tarea_numero")
        if n and 1 <= n <= len(tareas) and tareas[n - 1].id:
            b["tarea_id"], b["lista_id"] = tareas[n - 1].id, tareas[n - 1].lista_id
    plan["otro_dia"] = [tareas[n - 1].titulo for n in plan.pop("tareas_para_otro_dia", []) if 1 <= n <= len(tareas)]
    plan["generado"] = momento.strftime("%H:%M")
    plan["agendado"] = False
    plan["dia"] = dia.isoformat()
    plan["ventana"] = {"desde": desde.strftime("%H:%M"), "hasta": hasta.strftime("%H:%M"), "libre": libre}
    archivo_plan(dia).write_text(json.dumps(plan, ensure_ascii=False))
    return jsonify(plan)


@app.post("/api/agendar")
@requiere_login
def api_agendar():
    dia = ahora().date() + timedelta(days=1 if (request.json or {}).get("dia") == "manana" else 0)
    if not archivo_plan(dia).exists():
        return jsonify(error="Primero genera tu horario."), 400
    plan = json.loads(archivo_plan(dia).read_text())
    g = google()
    g.borrar_bloques_del_organizador(dia)
    creados = 0
    for b in plan["bloques"]:
        if b["tipo"] not in TIPOS_AGENDABLES:
            continue
        try:
            ini = datetime.combine(dia, datetime.strptime(b["inicio"], "%H:%M").time(), cfg.zona)
            fin = datetime.combine(dia, datetime.strptime(b["fin"], "%H:%M").time(), cfg.zona)
        except ValueError:
            continue
        if fin <= ini:
            continue
        g.crear_bloque(f"{ICONOS.get(b['tipo'], '')} {b['titulo']}".strip(), ini, fin, b.get("nota", ""))
        creados += 1
    plan["agendado"] = True
    archivo_plan(dia).write_text(json.dumps(plan, ensure_ascii=False))
    return jsonify(creados=creados)


@app.get("/api/dia")
@requiere_login
def api_dia():
    """Agenda de otro día (hasta dos semanas adelante): eventos, bloques de Orga y tareas que vencen."""
    hoy = ahora().date()
    try:
        dia = date.fromisoformat(request.args.get("fecha", ""))
    except ValueError:
        return jsonify(error="Fecha no válida."), 400
    if not hoy <= dia <= hoy + timedelta(days=13):
        return jsonify(error="Solo puedo mostrar las próximas dos semanas."), 400
    g = google()
    return jsonify(
        fecha=dia.isoformat(),
        eventos=[
            {
                "id": e.id,
                "hecho": False,
                "titulo": e.titulo,
                "inicio": e.inicio.strftime("%H:%M"),
                "fin": e.fin.strftime("%H:%M"),
                "todo_el_dia": e.todo_el_dia,
                "organizador": e.creado_por_organizador,
                "calendario": e.calendario,
            }
            for e in g.eventos_del_dia(dia)
        ],
        tareas=[t.titulo for t in g.tareas_pendientes() if t.vence == dia],
    )


@app.post("/api/agenda/marcar")
@requiere_login
def api_agenda_marcar():
    datos = request.json or {}
    evento_id = str(datos.get("id") or "")[:300]
    if not evento_id:
        return jsonify(error="Falta el evento."), 400
    dia = ahora().date()
    cumplidos = agenda_cumplida(dia)
    if datos.get("hecho", True):
        cumplidos.add(evento_id)
    else:
        cumplidos.discard(evento_id)
    archivo_agenda(dia).write_text(json.dumps(sorted(cumplidos)))
    premio = juego.actividad("evento", evento_id, dia, str(datos.get("titulo") or "")) if datos.get("hecho", True) else None
    return jsonify(ok=True, premio=premio)


@app.post("/api/tareas/completar")
@requiere_login
def api_completar():
    datos = request.json or {}
    google().completar_tarea_id(datos["lista_id"], datos["id"])
    premio = juego.actividad("tarea", f"{datos['lista_id']}:{datos['id']}", ahora().date(), str(datos.get("titulo") or ""))
    return jsonify(ok=True, premio=premio)


@app.post("/api/tareas/nueva")
@requiere_login
def api_nueva():
    datos = request.json or {}
    titulo = (datos.get("titulo") or "").strip()[:300]
    if not titulo:
        return jsonify(error="Escribe el nombre de la tarea."), 400
    google().crear_tarea(titulo, vence=ahora().date() if datos.get("hoy") else None)
    return jsonify(ok=True)


@app.post("/api/chat")
@requiere_login
def api_chat():
    if not ia_disponible():
        return jsonify(error="Falta configurar la clave de Claude (ANTHROPIC_API_KEY)."), 400
    historial = (request.json or {}).get("historial", [])[-20:]
    historial = [
        {"role": m["role"], "content": str(m["content"])[:2000]}
        for m in historial
        if m.get("role") in ("user", "assistant") and m.get("content")
    ]
    while historial and historial[0]["role"] != "user":
        historial.pop(0)
    if not historial or historial[-1]["role"] != "user":
        return jsonify(error="Escribe un mensaje."), 400
    momento = ahora()
    dia = momento.date()
    g = google()
    if gemini_disponible():
        agente = Agente(g, cfg, metas, momento)
        imagen, mime = None, "image/jpeg"
        datos_img = (request.json or {}).get("imagen")
        if datos_img:
            import base64
            cabecera, _, b64 = datos_img.partition(",")
            if cabecera.startswith("data:image/"):
                mime = cabecera[5:].split(";")[0]
            imagen = base64.b64decode(b64 or cabecera)
        texto = agente.conversar(historial, imagen, mime)
        return jsonify(respuesta=texto, acciones=agente.acciones)
    eventos, tareas = datos_del_dia(g, dia)
    huecos = huecos_libres(eventos, dia, cfg, desde=momento)
    contexto = construir_contexto(dia, momento, eventos, tareas, huecos, cfg)
    contexto = contexto.replace("\n\nArma mi plan del día.", "")
    if archivo_plan(dia).exists():
        plan = json.loads(archivo_plan(dia).read_text())
        contexto += "\n\nPLAN ACTUAL DE HOY:\n" + "\n".join(
            f"- {b['inicio']}-{b['fin']} {b['titulo']}" for b in plan["bloques"]
        )
    return jsonify(respuesta=conversar(contexto, historial))


@app.post("/api/voz")
@requiere_login
def api_voz():
    """Recibe un mensaje de voz (data URL en base64) y devuelve su transcripción."""
    if not gemini_disponible():
        return jsonify(error="Los mensajes de voz necesitan la clave de Gemini."), 400
    import base64

    cabecera, _, b64 = ((request.json or {}).get("audio") or "").partition(",")
    if not b64:
        return jsonify(error="No llegó el audio."), 400
    mime = cabecera[5:].split(";")[0] if cabecera.startswith("data:audio/") else "audio/wav"
    texto = transcribir(base64.b64decode(b64), mime)
    if not texto:
        return jsonify(error="No logré entender el audio. Intenta hablar más cerca del micrófono."), 422
    return jsonify(texto=texto)


@app.post("/api/hablar")
@requiere_login
def api_hablar():
    """Devuelve el audio (WAV) de un texto leído con la voz del agente."""
    if not gemini_disponible():
        return jsonify(error="La voz necesita la clave de Gemini."), 400
    texto = ((request.json or {}).get("texto") or "").strip()[:1800]
    if not texto:
        return jsonify(error="No hay texto para leer."), 400
    audio = hablar(texto)
    return app.response_class(audio, mimetype="audio/wav", headers={"Cache-Control": "no-store"})


@app.get("/api/motivacion")
@requiere_login
def api_motivacion():
    if not gemini_disponible():
        return jsonify(motivacion=None)
    momento = ahora()
    archivo = cfg.carpeta_datos / f"motivacion-{momento.date().isoformat()}.json"
    if archivo.exists() and not request.args.get("nuevo"):
        return jsonify(motivacion=json.loads(archivo.read_text()))
    m = motivacion_del_dia(google(), cfg, metas, momento)
    archivo.write_text(json.dumps(m, ensure_ascii=False))
    return jsonify(motivacion=m)


@app.get("/api/metas")
@requiere_login
def api_metas():
    return jsonify(metas=metas.listar())


@app.post("/api/metas")
@requiere_login
def api_metas_nueva():
    datos = request.json or {}
    texto = (datos.get("texto") or "").strip()
    if not texto:
        return jsonify(error="Escribe tu meta."), 400
    metas.agregar(texto, datos.get("porque", ""))
    return jsonify(metas=metas.listar())


@app.delete("/api/metas/<meta_id>")
@requiere_login
def api_metas_quitar(meta_id):
    metas.quitar(meta_id)
    return jsonify(metas=metas.listar())


from .mcp_orga import bp as mcp_bp  # noqa: E402  (conector de Orga para Claude)

app.register_blueprint(mcp_bp)


if __name__ == "__main__":
    puerto = int(os.getenv("PORT", "8000"))
    print(f"\n🌟 Organizador listo: abre http://localhost:{puerto} en tu navegador\n")
    app.run(host="0.0.0.0", port=puerto, debug=False)


# ---------------------------------------------------------------- Mi Oficina IA: API

oficina = Oficina(cfg.carpeta_datos)
estudio_voz = EstudioVoz(cfg.carpeta_datos)
voces = Voces(cfg.carpeta_datos, estudio_voz)
_reportes_cache: dict = {"t": None, "datos": None}


def datos_finanzas_paulo() -> dict:
    """Finanzas personales: la hoja «FINANZAS PAULO» en vivo (con la conexión de Google que tiene permiso de
    Sheets) o, si no se puede, la última copia guardada en finvital_datos.json. El colegio no se mezcla aquí."""
    from . import finanzas_paulo
    try:
        return finanzas_paulo.leer_publica()
    except Exception as e:  # noqa: BLE001
        app.logger.warning("FINANZAS PAULO pública no disponible: %s", e)
    try:
        from . import colegio as _col
        from . import colegio_sheets as _cs
        creds = _cs.credenciales(_col.TOKEN_SHEETS)
        if creds is not None:
            return finanzas_paulo.leer_hoja(creds)
    except Exception as e:  # noqa: BLE001
        cuenta = ""
        try:
            cuenta = _col._cargar().get("config", {}).get("googleCuenta", "")
        except Exception:  # noqa: BLE001
            pass
        app.logger.warning("No pude leer FINANZAS PAULO en vivo: %s %s (cuenta conectada: %s)",
                           type(e).__name__, getattr(e, "status_code", ""), cuenta[:3] + "…" if cuenta else "ninguna")
    try:
        with open(os.path.join(os.path.dirname(__file__), "finvital_datos.json"), encoding="utf-8") as f:
            copia = json.load(f)
    except (OSError, ValueError):
        copia = {}
    return {"gastos": copia.get("gastos", []), "ingresos": [], "presupuestos": {}, "ahorro": {},
            "fuente": "copia", "generado": copia.get("generado")}


def reporte_lucia(hoy) -> dict:
    from . import finanzas_paulo
    try:
        return finanzas_paulo.reporte(datos_finanzas_paulo(), hoy)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "cifras": [], "top": [], "texto": f"No pude leer tus finanzas personales ({type(e).__name__})."}


def reporte_leo(hoy) -> dict:
    """Finanzas del colegio (Google Sheets «FINANZAS COLEGIO 2026»). Basta con que la hoja esté compartida con
    «cualquier persona con el enlace»; si no, usa la conexión de Google del colegio."""
    from . import colegio as _col
    from . import colegio_reporte, colegio_sheets as _cs
    libro = colegio_reporte.LIBRO_COLEGIO
    try:
        libro = _col._libro_id(_col._cargar()) or libro
    except Exception:  # noqa: BLE001
        pass
    try:
        return colegio_reporte.reporte(colegio_reporte.leer_publico(libro), hoy)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("Luis no pudo leer la hoja pública del colegio: %s", e)
    try:
        creds = _cs.credenciales(_col.TOKEN_SHEETS)
        if creds is not None:
            return colegio_reporte.reporte(colegio_reporte.leer(creds, libro), hoy)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("Luis no pudo leer la hoja del colegio con Google: %s", e)
    return {"ok": False, "cifras": [], "alertas": [], "alerta": "No pude abrir la hoja del colegio",
            "texto": "No pude abrir la hoja «FINANZAS COLEGIO 2026». Revisa que siga compartida como «cualquier persona con "
                     f"el enlace». También puedes leerla con el conector de Google Sheets: spreadsheetId {libro}."}


def reportes_oficina(forzar: bool = False) -> dict:
    """Reportes automáticos (sin IA) de Tomás (pendientes), Lucía (finanzas personales) y Luis (colegio). Se guardan 5 minutos."""
    momento = ahora()
    if not forzar and _reportes_cache["t"] and (momento - _reportes_cache["t"]).total_seconds() < 300:
        return _reportes_cache["datos"]
    res = {}
    try:
        res["tomas"] = reporte_pendientes(google(), momento.date(), cfg.zona) if credenciales_google() else \
            {"ok": False, "alerta": "Conecta Google en Orga para ver tus pendientes", "items": [], "cifras": [],
             "texto": "Orga no está conectado a Google: abre Orga y pulsa «Conectar Google»."}
    except Exception as e:  # noqa: BLE001
        res["tomas"] = {"ok": False, "items": [], "cifras": [], "texto": f"No pude leer tus pendientes ({type(e).__name__})."}
    res["lucia"] = reporte_lucia(momento.date())
    res["leo"] = reporte_leo(momento.date())
    _reportes_cache.update(t=momento, datos=res)
    return res


def _oficina(fn):
    try:
        res = fn()
    except (ErrorOficina, ValueError) as e:
        return jsonify(error=str(e) if isinstance(e, ErrorOficina) else "Dato no válido."), 400
    return jsonify(res=res, estado=oficina.estado(reportes_oficina()))


@app.get("/api/oficina")
@requiere_login
def api_oficina():
    return jsonify(oficina.estado(reportes_oficina(request.args.get("forzar") == "1")))


@app.post("/api/oficina/tareas")
@requiere_login
def api_oficina_crear_tarea():
    d = request.json or {}
    return _oficina(lambda: oficina.crear_tarea(d.get("agente"), d.get("titulo"), d.get("detalle", "")))


@app.post("/api/oficina/tareas/<tid>")
@requiere_login
def api_oficina_tarea(tid):
    d = request.json or {}
    if d.get("borrar"):
        return _oficina(lambda: oficina.borrar_tarea(tid))
    if d.get("estado"):
        return _oficina(lambda: oficina.mover_tarea(tid, d["estado"]))
    return _oficina(lambda: oficina.editar_tarea(tid, d.get("titulo"), d.get("detalle"), d.get("agente")))


@app.post("/api/oficina/entregas/<eid>")
@requiere_login
def api_oficina_entrega(eid):
    d = request.json or {}
    if d.get("borrar"):
        return _oficina(lambda: oficina.borrar_entrega(eid))
    return _oficina(lambda: oficina.revisar(eid, bool(d.get("aprobar")), d.get("comentario", "")))


@app.post("/api/oficina/mensajes")
@requiere_login
def api_oficina_mensaje():
    d = request.json or {}
    return _oficina(lambda: oficina.mensaje(d.get("agente"), d.get("texto")))


@app.post("/api/oficina/agentes/<aid>")
@requiere_login
def api_oficina_agente(aid):
    d = request.json or {}
    if "pausa" in d:
        return _oficina(lambda: oficina.pausar(aid, bool(d["pausa"])))
    return _oficina(lambda: oficina.marcar_visto(aid))


# ---- voces con ElevenLabs (Vera y Ana)
def _voz(fn):
    try:
        res = fn()
    except ErrorVoz as e:
        return jsonify(error=str(e)), 400
    return jsonify(res=res, voz=voces.estado())


@app.get("/api/oficina/voz")
@requiere_login
def api_oficina_voz():
    return jsonify(voces.estado())


@app.post("/api/oficina/voz/conectar")
@requiere_login
def api_voz_conectar():
    d = request.json or {}
    return _voz(lambda: voces.conectar(d.get("clave"), d.get("agente", "vera"), bool(d.get("ambas"))))


@app.post("/api/oficina/voz/desconectar")
@requiere_login
def api_voz_desconectar():
    return _voz(lambda: voces.desconectar((request.json or {}).get("agente", "")))


@app.post("/api/oficina/voz/elegir")
@requiere_login
def api_voz_elegir():
    d = request.json or {}
    return _voz(lambda: voces.elegir_voz(d.get("agente"), d.get("voz")))


@app.post("/api/oficina/voz/generar")
@requiere_login
def api_voz_generar():
    d = request.json or {}
    return _voz(lambda: voces.generar(d.get("agente"), d.get("texto"), d.get("titulo", ""), d.get("modelo", "")))


@app.post("/api/oficina/voz/audios/<aid>")
@requiere_login
def api_voz_audio_borrar(aid):
    return _voz(lambda: voces.borrar_audio(aid))


@app.get("/oficina/audio/<aid>.mp3")
@requiere_login
def oficina_audio(aid):
    from flask import abort, send_file
    p = voces.ruta_audio(aid)
    if not p:
        abort(404)
    a = voces.audio(aid) or {}
    nombre = re.sub(r"[^A-Za-z0-9 _-]+", "", a.get("titulo", "audio"))[:50].strip() or "audio"
    return send_file(p, mimetype="audio/mpeg", conditional=True, as_attachment=request.args.get("descargar") == "1",
                     download_name=f"{a.get('agente', 'voz')} - {nombre}.mp3")


# ---- Mi Estudio de Voz (motor propio)
def _ev(fn):
    try:
        res = fn()
    except (ErrorEstudioVoz, ErrorVoz) as e:
        return jsonify(error=str(e)), 400
    return jsonify(res=res, estado=estudio_voz.estado())


@app.get("/api/voz")
@requiere_login
def api_ev_estado():
    if not estudio_voz.modelo_listo():
        estudio_voz.descargar_modelo()
    return jsonify(estudio_voz.estado())


@app.post("/api/voz/generar")
@requiere_login
def api_ev_generar():
    d = request.json or {}
    return _ev(lambda: estudio_voz.generar(d.get("texto"), d.get("voz", ""), d.get("velocidad", 1.0), d.get("idioma", ""),
                                           d.get("titulo", ""), subtitulos=d.get("subtitulos", True) is not False))


@app.post("/api/voz/voces")
@requiere_login
def api_ev_crear_voz():
    d = request.json or {}
    return _ev(lambda: estudio_voz.crear_voz(d.get("nombre"), d.get("a"), d.get("b"), d.get("peso", 50), d.get("idioma", "es"),
                                             d.get("desc", "")))


@app.post("/api/voz/voces/<vid>/borrar")
@requiere_login
def api_ev_borrar_voz(vid):
    return _ev(lambda: estudio_voz.borrar_voz(vid))


@app.post("/api/voz/favorita")
@requiere_login
def api_ev_favorita():
    return _ev(lambda: estudio_voz.elegir_favorita((request.json or {}).get("voz", "")))


@app.post("/api/voz/audios/<aid>/borrar")
@requiere_login
def api_ev_borrar_audio(aid):
    return _ev(lambda: estudio_voz.borrar_audio(aid))


@app.get("/voz/muestra/<vid>.mp3")
@requiere_login
def ev_muestra(vid):
    from flask import send_file
    try:
        p = estudio_voz.muestra(vid)
    except ErrorEstudioVoz as e:
        return jsonify(error=str(e)), 400
    return send_file(p, mimetype="audio/mpeg", conditional=True, max_age=86400)


@app.get("/voz/audio/<aid>.<ext>")
@requiere_login
def ev_audio(aid, ext):
    from flask import abort, send_file
    p = estudio_voz.ruta(aid, ext)
    if not p:
        abort(404)
    a = estudio_voz.audio(aid) or {}
    nombre = re.sub(r"[^A-Za-z0-9 _-]+", "", a.get("titulo", "audio"))[:50].strip() or "audio"
    return send_file(p, mimetype="audio/mpeg" if ext == "mp3" else "application/x-subrip", conditional=True,
                     as_attachment=request.args.get("descargar") == "1" or ext == "srt", download_name=f"{nombre}.{ext}")


@app.post("/api/oficina/voz/motor")
@requiere_login
def api_voz_motor():
    d = request.json or {}
    return _voz(lambda: voces.elegir_motor(d.get("agente"), d.get("motor")))


@app.get("/api/oficina/conector")
@requiere_login
def api_oficina_conector():
    from .mcp_orga import clave_oficina
    return jsonify(url=request.host_url.replace("http://", "https://", 1).rstrip("/") + "/mcp-oficina/" + clave_oficina())
