"""Mi Estudio de Voz: texto a voz propio, sin servicios externos.

Usa Kokoro (modelo abierto, licencia Apache 2.0) con onnxruntime en el mismo servidor.
La primera vez descarga el modelo (~120 MB) desde GitHub a <carpeta de datos>/modelos_voz.
Lo carga en memoria solo cuando se usa y lo libera tras unos minutos sin uso, para no
gastar memoria del servidor.

Además de leer el texto, cada audio sale con subtítulos (.srt) por frases cortas,
listos para CapCut, y se pueden crear voces propias mezclando dos voces.
"""
from __future__ import annotations

import gc
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime
from pathlib import Path

import requests

URL_MODELOS = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
ARCHIVOS = {"kokoro-v1.0.int8.onnx": 80_000_000, "voices-v1.0.bin": 20_000_000}  # nombre: tamaño mínimo esperado
MAX_TEXTO = 8000
MAX_AUDIOS = 80
MAX_MIAS = 30
LIBERAR_TRAS = 600  # segundos sin uso antes de liberar la memoria
TASA = 24000

IDIOMAS = {"es": "Español", "en-us": "Inglés (EE. UU.)", "en-gb": "Inglés (Reino Unido)", "pt-br": "Portugués (Brasil)",
           "fr-fr": "Francés", "it": "Italiano"}
_IDIOMA_PREFIJO = {"e": "es", "a": "en-us", "b": "en-gb", "p": "pt-br", "f": "fr-fr", "i": "it"}

# Voces base del modelo, con nombre y descripción en español.
VOCES = {
    "em_alex": ("Alex", "hombre · español · claro y cercano"),
    "em_santa": ("Santa", "hombre · español · grave y alegre"),
    "ef_dora": ("Dora", "mujer · español · cálida"),
    "pm_alex": ("Alex PT", "hombre · portugués"), "pm_santa": ("Santa PT", "hombre · portugués · grave"),
    "pf_dora": ("Dora PT", "mujer · portugués"),
    "am_michael": ("Michael", "hombre · inglés · narrador"), "am_onyx": ("Onyx", "hombre · inglés · muy grave"),
    "am_fenrir": ("Fenrir", "hombre · inglés · intenso"), "am_puck": ("Puck", "hombre · inglés · juvenil"),
    "am_echo": ("Echo", "hombre · inglés"), "am_eric": ("Eric", "hombre · inglés"), "am_liam": ("Liam", "hombre · inglés"),
    "am_adam": ("Adam", "hombre · inglés"), "am_santa": ("Santa EN", "hombre · inglés · grave"),
    "af_heart": ("Heart", "mujer · inglés · expresiva"), "af_bella": ("Bella", "mujer · inglés · enérgica"),
    "af_nicole": ("Nicole", "mujer · inglés · susurrada"), "af_sarah": ("Sarah", "mujer · inglés"),
    "af_sky": ("Sky", "mujer · inglés · juvenil"), "af_nova": ("Nova", "mujer · inglés"), "af_kore": ("Kore", "mujer · inglés"),
    "af_aoede": ("Aoede", "mujer · inglés"), "af_alloy": ("Alloy", "mujer · inglés"), "af_jessica": ("Jessica", "mujer · inglés"),
    "af_river": ("River", "mujer · inglés"),
    "bm_george": ("George", "hombre · inglés británico · maduro"), "bm_fable": ("Fable", "hombre · inglés británico · cuentacuentos"),
    "bm_daniel": ("Daniel", "hombre · inglés británico"), "bm_lewis": ("Lewis", "hombre · inglés británico"),
    "bf_emma": ("Emma", "mujer · inglés británico"), "bf_isabella": ("Isabella", "mujer · inglés británico"),
    "bf_alice": ("Alice", "mujer · inglés británico"), "bf_lily": ("Lily", "mujer · inglés británico"),
    "ff_siwis": ("Siwis", "mujer · francés"), "if_sara": ("Sara", "mujer · italiano"), "im_nicola": ("Nicola", "hombre · italiano"),
}

# Voces ya mezcladas que vienen de fábrica (se pueden usar como cualquier otra).
MEZCLAS_CASA = [
    {"id": "casa_narrador", "nombre": "Narrador épico", "a": "em_alex", "b": "am_onyx", "peso": 60, "idioma": "es",
     "desc": "hombre · español · grave y dramático (ideal para lore)"},
    {"id": "casa_documental", "nombre": "Documental", "a": "em_alex", "b": "bm_george", "peso": 55, "idioma": "es",
     "desc": "hombre · español · serio y pausado"},
    {"id": "casa_energia", "nombre": "Energía", "a": "em_alex", "b": "am_puck", "peso": 60, "idioma": "es",
     "desc": "hombre · español · rápido y juvenil (virales)"},
    {"id": "casa_presentadora", "nombre": "Presentadora", "a": "ef_dora", "b": "af_bella", "peso": 60, "idioma": "es",
     "desc": "mujer · español · enérgica (virales)"},
    {"id": "casa_calma", "nombre": "Calma", "a": "ef_dora", "b": "af_heart", "peso": 55, "idioma": "es",
     "desc": "mujer · español · suave"},
]

_candado_datos = threading.Lock()
_candado_motor = threading.Lock()


class ErrorEstudio(Exception):
    pass


def _limpiar(texto: str) -> str:
    from .voces import limpiar_md
    return limpiar_md(texto)


def _srt_tiempo(s: float) -> str:
    ms = int(round(s * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    seg, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{seg:02d},{ms:03d}"


def _frases(parrafo: str) -> list[str]:
    """Divide un párrafo en frases (por . ! ? …), sin perder los signos."""
    partes = re.split(r"(?<=[.!?…])\s+(?=[¿¡«\"'(A-ZÁÉÍÓÚÑ0-9])", parrafo.strip())
    return [p.strip() for p in partes if p.strip()]


def _trozos_sub(frase: str, max_palabras: int = 6) -> list[str]:
    """Corta una frase en trozos cortos para subtítulos, prefiriendo cortar en comas."""
    palabras = frase.split()
    if len(palabras) <= max_palabras:
        return [frase]
    trozos, actual = [], []
    for p in palabras:
        actual.append(p)
        corte = p.endswith((",", ";", ":")) and len(actual) >= 3
        if len(actual) >= max_palabras or corte:
            trozos.append(" ".join(actual))
            actual = []
    if actual:
        if len(actual) <= 2 and trozos:
            trozos[-1] += " " + " ".join(actual)
        else:
            trozos.append(" ".join(actual))
    return trozos


class EstudioVoz:
    def __init__(self, carpeta) -> None:
        self.carpeta = Path(carpeta)
        self.dir_modelo = self.carpeta / "modelos_voz"
        self.dir = self.carpeta / "estudio_voz"
        self.archivo = self.dir / "estudio.json"
        self._motor = None
        self._ultimo_uso = 0.0
        self._descarga = {"estado": "", "error": "", "progreso": 0}
        threading.Thread(target=self._vigilar_memoria, daemon=True).start()

    # ------------------------------------------------------------ datos
    def _cargar(self) -> dict:
        with _candado_datos:
            try:
                d = json.loads(self.archivo.read_text(encoding="utf-8")) if self.archivo.exists() else {}
            except (OSError, ValueError):
                d = {}
        d.setdefault("audios", [])
        d.setdefault("mias", [])
        d.setdefault("favorita", "casa_narrador")
        return d

    def _guardar(self, d: dict) -> None:
        with _candado_datos:
            self.dir.mkdir(parents=True, exist_ok=True)
            tmp = self.archivo.with_suffix(".tmp")
            tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
            tmp.replace(self.archivo)

    # ------------------------------------------------------------ modelo
    def modelo_listo(self) -> bool:
        return all((self.dir_modelo / n).exists() and (self.dir_modelo / n).stat().st_size >= m for n, m in ARCHIVOS.items())

    def descargar_modelo(self, esperar: bool = False) -> dict:
        """Baja el modelo desde GitHub (una sola vez). En segundo plano salvo que esperar=True."""
        if self.modelo_listo():
            return {"estado": "listo"}
        if self._descarga["estado"] != "descargando":
            self._descarga = {"estado": "descargando", "error": "", "progreso": 0}
            hilo = threading.Thread(target=self._bajar, daemon=True)
            hilo.start()
            if esperar:
                hilo.join(timeout=170)
        return dict(self._descarga)

    def _bajar(self) -> None:
        try:
            self.dir_modelo.mkdir(parents=True, exist_ok=True)
            total = sum(ARCHIVOS.values()) * 1.2
            hecho = 0
            for nombre, minimo in ARCHIVOS.items():
                destino = self.dir_modelo / nombre
                if destino.exists() and destino.stat().st_size >= minimo:
                    hecho += destino.stat().st_size
                    continue
                tmp = destino.with_suffix(".parcial")
                with requests.get(URL_MODELOS + nombre, stream=True, timeout=60) as r:
                    r.raise_for_status()
                    with open(tmp, "wb") as f:
                        for trozo in r.iter_content(1 << 20):
                            f.write(trozo)
                            hecho += len(trozo)
                            self._descarga["progreso"] = min(99, int(hecho * 100 / total))
                if tmp.stat().st_size < minimo:
                    tmp.unlink(missing_ok=True)
                    raise ErrorEstudio(f"La descarga de {nombre} quedó incompleta.")
                tmp.replace(destino)
            self._descarga = {"estado": "listo", "error": "", "progreso": 100}
        except Exception as e:  # noqa: BLE001 - se muestra al usuario
            self._descarga = {"estado": "error", "error": f"No pude descargar el modelo de voz: {e}", "progreso": 0}

    def _motor_listo(self):
        if not self.modelo_listo():
            st = self.descargar_modelo()
            if st.get("estado") == "error":
                raise ErrorEstudio(st["error"] + " Intenta de nuevo en un rato.")
            raise ErrorEstudio(f"Preparando el motor de voz por primera vez (descargando el modelo, {st.get('progreso', 0)}%). "
                               "Tarda 1 o 2 minutos; vuelve a intentar enseguida.")
        if self._motor is None:
            import onnxruntime as rt
            from kokoro_onnx import Kokoro
            op = rt.SessionOptions()
            op.intra_op_num_threads = max(1, min(4, os.cpu_count() or 2))
            op.inter_op_num_threads = 1
            ses = rt.InferenceSession(str(self.dir_modelo / "kokoro-v1.0.int8.onnx"), sess_options=op,
                                      providers=["CPUExecutionProvider"])
            self._motor = Kokoro.from_session(ses, str(self.dir_modelo / "voices-v1.0.bin"))
        self._ultimo_uso = time.time()
        return self._motor

    def _vigilar_memoria(self) -> None:
        while True:
            time.sleep(60)
            if self._motor is not None and time.time() - self._ultimo_uso > LIBERAR_TRAS:
                with _candado_motor:
                    if self._motor is not None and time.time() - self._ultimo_uso > LIBERAR_TRAS:
                        self._motor = None
                        gc.collect()

    # ------------------------------------------------------------ voces
    def voces(self) -> list[dict]:
        d = self._cargar()
        lista = [{"id": v["id"], "nombre": v["nombre"], "desc": v["desc"], "tipo": "casa", "idioma": v["idioma"],
                  "receta": f"{VOCES[v['a']][0]} {v['peso']}% + {VOCES[v['b']][0]} {100 - v['peso']}%"} for v in MEZCLAS_CASA]
        for v in d["mias"]:
            lista.append({"id": v["id"], "nombre": v["nombre"], "desc": v.get("desc") or "mi voz", "tipo": "mia",
                          "idioma": v["idioma"], "receta": f"{VOCES.get(v['a'], (v['a'],))[0]} {v['peso']}% + "
                                                           f"{VOCES.get(v['b'], (v['b'],))[0]} {100 - v['peso']}%"})
        for vid, (n, desc) in VOCES.items():
            lista.append({"id": vid, "nombre": n, "desc": desc, "tipo": "base", "idioma": _IDIOMA_PREFIJO.get(vid[0], "en-us")})
        return lista

    def buscar_voz(self, q: str) -> dict:
        q = str(q or "").strip().lower()
        vs = self.voces()
        v = next((x for x in vs if x["id"].lower() == q or x["nombre"].lower() == q), None) or \
            next((x for x in vs if q and q in x["nombre"].lower()), None)
        if not v:
            raise ErrorEstudio(f"No encontré la voz «{q}». Voces: " + ", ".join(x["nombre"] for x in vs[:20]))
        return v

    def _estilo(self, motor, vid: str):
        receta = next((v for v in MEZCLAS_CASA if v["id"] == vid), None) or \
            next((v for v in self._cargar()["mias"] if v["id"] == vid), None)
        if receta:
            w = receta["peso"] / 100
            return motor.get_voice_style(receta["a"]) * w + motor.get_voice_style(receta["b"]) * (1 - w)
        if vid in VOCES:
            return vid
        raise ErrorEstudio("Esa voz ya no existe. Elige otra.")

    def crear_voz(self, nombre: str, a: str, b: str, peso: int = 50, idioma: str = "es", desc: str = "") -> dict:
        nombre = str(nombre or "").strip()[:40]
        if not nombre:
            raise ErrorEstudio("Ponle un nombre a tu voz.")
        if a not in VOCES or b not in VOCES:
            raise ErrorEstudio("Elige dos voces base para mezclar.")
        try:
            peso = max(0, min(100, int(peso)))
        except (TypeError, ValueError):
            peso = 50
        idioma = idioma if idioma in IDIOMAS else _IDIOMA_PREFIJO.get(a[0], "es")
        d = self._cargar()
        if len(d["mias"]) >= MAX_MIAS:
            raise ErrorEstudio(f"Ya tienes {MAX_MIAS} voces propias. Borra alguna para crear otra.")
        if any(v["nombre"].lower() == nombre.lower() for v in self.voces()):
            raise ErrorEstudio("Ya hay una voz con ese nombre. Elige otro.")
        v = {"id": "mia_" + secrets.token_hex(4), "nombre": nombre, "a": a, "b": b, "peso": peso, "idioma": idioma,
             "desc": str(desc or "").strip()[:80] or f"mezcla de {VOCES[a][0]} y {VOCES[b][0]}"}
        d["mias"].append(v)
        self._guardar(d)
        return v

    def borrar_voz(self, vid: str) -> dict:
        d = self._cargar()
        v = next((x for x in d["mias"] if x["id"] == vid), None)
        if not v:
            raise ErrorEstudio("Solo puedes borrar voces que creaste tú.")
        d["mias"] = [x for x in d["mias"] if x["id"] != vid]
        if d.get("favorita") == vid:
            d["favorita"] = "casa_narrador"
        self._guardar(d)
        return v

    def elegir_favorita(self, vid: str) -> dict:
        v = self.buscar_voz(vid)
        d = self._cargar()
        d["favorita"] = v["id"]
        self._guardar(d)
        return v

    # ------------------------------------------------------------ generar
    def generar(self, texto: str, voz: str = "", velocidad: float = 1.0, idioma: str = "", titulo: str = "",
                origen: str = "estudio", subtitulos: bool = True) -> dict:
        import numpy as np

        texto = _limpiar(texto)
        if not texto:
            raise ErrorEstudio("Escribe el texto que quieres convertir en voz.")
        if len(texto) > MAX_TEXTO:
            raise ErrorEstudio(f"El texto es muy largo ({len(texto)} letras). El máximo por audio es {MAX_TEXTO}.")
        d = self._cargar()
        v = self.buscar_voz(voz or d.get("favorita") or "casa_narrador")
        idioma = idioma if idioma in IDIOMAS else v["idioma"]
        try:
            velocidad = max(0.6, min(1.6, float(velocidad or 1.0)))
        except (TypeError, ValueError):
            velocidad = 1.0
        # [pausa] = silencio de 0.8 s; un salto de línea = 0.35 s
        bloques = []
        for i, parte in enumerate(re.split(r"\[\s*pausa\s*\]", texto, flags=re.I)):
            if i:
                bloques.append(("silencio", 0.8))
            for parrafo in [p for p in re.split(r"\n+", parte) if p.strip()]:
                for fr in _frases(parrafo):
                    bloques.append(("frase", fr))
                bloques.append(("silencio", 0.35))
        while bloques and bloques[-1][0] == "silencio":
            bloques.pop()
        if not any(t == "frase" for t, _ in bloques):
            raise ErrorEstudio("No encontré palabras para leer en ese texto.")

        inicio = time.time()
        piezas, subs, t = [], [], 0.0
        with _candado_motor:
            motor = self._motor_listo()
            estilo = self._estilo(motor, v["id"])
            for tipo, val in bloques:
                if tipo == "silencio":
                    piezas.append(np.zeros(int(val * TASA), dtype=np.float32))
                    t += val
                    continue
                try:
                    audio, tasa = motor.create(val, voice=estilo, speed=velocidad, lang=idioma)
                except Exception as e:  # noqa: BLE001
                    raise ErrorEstudio(f"El motor de voz falló con la frase «{val[:60]}»: {e}") from None
                dur = len(audio) / tasa
                trozos = _trozos_sub(val)
                largo = sum(len(x) for x in trozos) or 1
                ti = t
                for tr in trozos:
                    dt = dur * len(tr) / largo
                    subs.append((ti, ti + dt, tr))
                    ti += dt
                piezas.append(audio.astype(np.float32))
                piezas.append(np.zeros(int(0.12 * TASA), dtype=np.float32))
                t += dur + 0.12
                self._ultimo_uso = time.time()
        total = np.concatenate(piezas)
        mp3 = _a_mp3(total, TASA)
        aid = secrets.token_hex(6)
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / f"{aid}.mp3").write_bytes(mp3)
        if subtitulos:
            srt = "\n".join(f"{i}\n{_srt_tiempo(a)} --> {_srt_tiempo(b)}\n{x}\n" for i, (a, b, x) in enumerate(subs, 1))
            (self.dir / f"{aid}.srt").write_text(srt, encoding="utf-8")
        reg = {"id": aid, "titulo": (str(titulo or "").strip() or texto[:60])[:120], "texto": texto[:MAX_TEXTO],
               "voz": v["nombre"], "voz_id": v["id"], "idioma": idioma, "velocidad": round(velocidad, 2),
               "segundos": round(len(total) / TASA, 1), "letras": len(texto), "origen": str(origen or "estudio")[:20],
               "creado": datetime.now().isoformat(timespec="seconds"), "kb": round(len(mp3) / 1024),
               "subtitulos": bool(subtitulos), "tardo": round(time.time() - inicio, 1)}
        d = self._cargar()
        d["audios"].append(reg)
        for viejo in d["audios"][:-MAX_AUDIOS]:
            for ext in ("mp3", "srt"):
                (self.dir / f"{viejo['id']}.{ext}").unlink(missing_ok=True)
        d["audios"] = d["audios"][-MAX_AUDIOS:]
        self._guardar(d)
        return reg

    def muestra(self, vid: str) -> Path:
        """Audio corto de ejemplo de una voz (se guarda para no generarlo cada vez)."""
        v = self.buscar_voz(vid)
        p = self.dir / "muestras" / f"{v['id']}.mp3"
        if p.exists():
            return p
        frases = {"es": "Hola. Esta es mi voz. ¿Sabías que con ella puedes narrar tus videos sin depender de nadie?",
                  "pt-br": "Olá. Esta é a minha voz, pronta para narrar os seus vídeos.",
                  "fr-fr": "Bonjour. Voici ma voix, prête à raconter vos vidéos.",
                  "it": "Ciao. Questa è la mia voce, pronta a raccontare i tuoi video."}
        texto = frases.get(v["idioma"], "Hi. This is my voice, ready to narrate your videos.")
        with _candado_motor:
            motor = self._motor_listo()
            audio, tasa = motor.create(texto, voice=self._estilo(motor, v["id"]), speed=1.0, lang=v["idioma"])
            self._ultimo_uso = time.time()
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(_a_mp3(audio, tasa))
        return p

    # ------------------------------------------------------------ archivos
    def ruta(self, aid: str, ext: str = "mp3") -> Path | None:
        if not re.fullmatch(r"[0-9a-f]{12}", aid or "") or ext not in ("mp3", "srt"):
            return None
        p = self.dir / f"{aid}.{ext}"
        return p if p.exists() else None

    def audio(self, aid: str) -> dict | None:
        return next((x for x in self._cargar()["audios"] if x["id"] == aid), None)

    def borrar_audio(self, aid: str) -> dict:
        d = self._cargar()
        a = next((x for x in d["audios"] if x["id"] == aid), None)
        if not a:
            raise ErrorEstudio("Ese audio ya no existe.")
        d["audios"] = [x for x in d["audios"] if x["id"] != aid]
        for ext in ("mp3", "srt"):
            (self.dir / f"{aid}.{ext}").unlink(missing_ok=True)
        self._guardar(d)
        return a

    def estado(self) -> dict:
        d = self._cargar()
        listo = self.modelo_listo()
        return {"modelo": "listo" if listo else (self._descarga["estado"] or "falta"), "progreso": self._descarga["progreso"],
                "error": self._descarga["error"], "en_memoria": self._motor is not None, "voces": self.voces(),
                "favorita": d.get("favorita"), "audios": list(reversed(d["audios"])), "idiomas": list(IDIOMAS.items()),
                "base": [{"id": k, "nombre": n, "desc": ds} for k, (n, ds) in VOCES.items()], "max_texto": MAX_TEXTO}

    def texto(self) -> str:
        e = self.estado()
        fav = next((v for v in e["voces"] if v["id"] == e["favorita"]), None)
        lin = [f"Mi Estudio de Voz (motor propio, gratis, en el servidor de Paulo). Modelo: {e['modelo']}. "
               f"Voz favorita: {fav['nombre'] if fav else '-'}.",
               "Voces en español: " + "; ".join(f"{v['nombre']} ({v['desc']})" for v in e["voces"] if v["idioma"] == "es")]
        if e["audios"]:
            lin.append("Últimos audios: " + "; ".join(f"«{a['titulo']}» ({a['voz']}, {a['segundos']} s, id {a['id']})"
                                                     for a in e["audios"][:6]))
        return "\n".join(lin)


def _a_mp3(audio, tasa: int) -> bytes:
    import lameenc
    import numpy as np
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2").tobytes()
    enc = lameenc.Encoder()
    enc.set_bit_rate(128)
    enc.set_in_sample_rate(tasa)
    enc.set_channels(1)
    enc.set_quality(2)
    return enc.encode(pcm) + enc.flush()
