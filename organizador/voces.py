"""Voces con ElevenLabs para los agentes de contenido (Vera y Ana).

La clave de ElevenLabs la pone el usuario en la app (o en la variable ELEVENLABS_API_KEY de Railway).
Se guarda en el disco del servidor y nunca se devuelve al navegador. Los audios quedan en
<carpeta de datos>/audios y se escuchan o descargan desde Mi Oficina.
"""
from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time
from datetime import datetime
from pathlib import Path

import requests

API = "https://api.elevenlabs.io"
AGENTES_VOZ = {"vera": "Vera", "ana": "Ana"}
MODELOS = {"eleven_multilingual_v2": "Mejor calidad", "eleven_flash_v2_5": "Rápido (gasta la mitad de créditos)"}
MAX_TEXTO = 5000
MAX_AUDIOS = 40
_candado = threading.Lock()


class ErrorVoz(Exception):
    pass


def limpiar_md(texto: str) -> str:
    """Quita la sintaxis de markdown para que la voz no lea símbolos."""
    lineas = []
    for l in str(texto or "").splitlines():
        s = l.strip()
        if re.fullmatch(r"\|?\s*:?-{2,}.*", s) or re.fullmatch(r"[-*_]{3,}", s):
            continue
        s = re.sub(r"^#{1,6}\s*", "", s)
        s = re.sub(r"^\s*[-*+]\s+", "", s)
        s = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)
        s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
        s = s.replace("**", "").replace("__", "").replace("`", "")
        s = re.sub(r"(?<!\w)[*_](\S[^*_]*\S|\S)[*_](?!\w)", r"\1", s)
        if s.startswith("|"):
            s = " · ".join(c.strip() for c in s.strip("|").split("|") if c.strip())
        lineas.append(s)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lineas)).strip()


class Voces:
    """Cada agente (Vera y Ana) puede tener su propia cuenta de ElevenLabs o compartir la misma clave."""

    def __init__(self, carpeta, estudio=None) -> None:
        self.estudio = estudio  # Mi Estudio de Voz (motor propio): alternativa gratis a ElevenLabs
        self.carpeta = Path(carpeta)
        self.archivo = self.carpeta / "elevenlabs.json"
        self.dir = self.carpeta / "audios"
        self._cache_voces: dict[str, tuple[float, list]] = {}

    # ------------------------------------------------------------ datos
    def _cargar(self) -> dict:
        with _candado:
            try:
                d = json.loads(self.archivo.read_text(encoding="utf-8")) if self.archivo.exists() else {}
            except (OSError, ValueError):
                d = {}
        d.setdefault("voces", {})
        d.setdefault("audios", [])
        d.setdefault("claves", {})
        d.setdefault("motor", {})
        d.setdefault("voz_estudio", {})
        if d.get("api_key"):  # versión anterior: una sola clave para las dos
            for ag in AGENTES_VOZ:
                d["claves"].setdefault(ag, d["api_key"])
            d.pop("api_key")
        return d

    def _guardar(self, d: dict) -> None:
        with _candado:
            self.carpeta.mkdir(parents=True, exist_ok=True)
            tmp = self.archivo.with_suffix(".tmp")
            tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
            tmp.replace(self.archivo)

    def _clave(self, agente: str, d: dict | None = None) -> str:
        return (os.environ.get("ELEVENLABS_API_KEY", "").strip()
                or (d or self._cargar())["claves"].get(agente, ""))

    def _clave_ok(self, agente: str, d: dict | None = None) -> str:
        clave = self._clave(agente, d)
        if not clave:
            raise ErrorVoz(f"ElevenLabs no está conectado para {AGENTES_VOZ[agente]}. Conéctalo en Mi Oficina → "
                           f"{AGENTES_VOZ[agente]} → pestaña «🎙️ Voz».")
        return clave

    # ------------------------------------------------------------ API de ElevenLabs
    def _pedir(self, metodo: str, ruta: str, clave: str | None = None, **kw) -> requests.Response:
        if not clave:
            raise ErrorVoz("ElevenLabs no está conectado. Conéctalo en Mi Oficina → Vera o Ana → 🎙️ Voz.")
        try:
            r = requests.request(metodo, API + ruta, headers={"xi-api-key": clave}, timeout=kw.pop("timeout", 30), **kw)
        except requests.RequestException:
            raise ErrorVoz("No pude comunicarme con ElevenLabs. Intenta de nuevo en un rato.") from None
        if r.ok:
            return r
        detalle = ""
        try:
            j = r.json().get("detail")
            detalle = j.get("message", "") if isinstance(j, dict) else str(j or "")
            estado = j.get("status", "") if isinstance(j, dict) else ""
        except ValueError:
            estado = ""
        if r.status_code == 401 and "permission" in (estado + detalle).lower():
            raise ErrorVoz("Tu clave de ElevenLabs no tiene permiso para esto. Crea una clave con acceso a «Text to Speech» y «Voices».")
        if r.status_code == 401 and ("unusual" in detalle.lower() or "free tier" in detalle.lower()):
            raise ErrorVoz("ElevenLabs bloqueó el plan gratis desde servidores en la nube («actividad inusual»). "
                           "Para usarlo desde la app necesitas un plan de pago de ElevenLabs.")
        if r.status_code == 401:
            raise ErrorVoz("La clave de ElevenLabs no es válida o la borraste. Vuelve a conectarla.")
        if r.status_code in (402, 429) or "quota" in (estado + detalle).lower():
            raise ErrorVoz("Se acabaron tus créditos de ElevenLabs de este mes (o hay demasiados pedidos a la vez). "
                           + (detalle[:200] if detalle else ""))
        raise ErrorVoz(f"ElevenLabs respondió con un error ({r.status_code}). {detalle[:200]}".strip())

    def _voces_api(self, clave: str, forzar: bool = False) -> list[dict]:
        c = self._cache_voces.get(clave)
        if not forzar and c and time.time() - c[0] < 600:
            return c[1]
        vs = []
        for v in self._pedir("GET", "/v1/voices", clave).json().get("voices", []):
            et = v.get("labels") or {}
            desc = ", ".join(str(et[k]) for k in ("gender", "accent", "age", "use_case", "descriptive") if et.get(k))
            vs.append({"id": v.get("voice_id"), "nombre": v.get("name") or "Voz", "desc": desc,
                       "muestra": v.get("preview_url") or "", "tipo": v.get("category") or ""})
        self._cache_voces[clave] = (time.time(), vs)
        return vs

    def _uso(self, clave: str) -> dict | None:
        try:
            j = self._pedir("GET", "/v1/user/subscription", clave, timeout=15).json()
        except ErrorVoz:
            return None
        return {"usados": j.get("character_count", 0), "limite": j.get("character_limit", 0), "plan": j.get("tier", ""),
                "renueva": j.get("next_character_count_reset_unix")}

    # ------------------------------------------------------------ acciones
    def conectar(self, clave: str, agente: str = "vera", ambas: bool = False) -> dict:
        agente = _agente(agente)
        clave = str(clave or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_\-]{20,120}", clave):
            raise ErrorVoz("Esa no parece una clave de ElevenLabs. Cópiala completa desde elevenlabs.io → Settings → API Keys.")
        if not clave.startswith("sk_"):
            raise ErrorVoz("Pegaste el ID de la clave, no la clave. La clave empieza con «sk_» y ElevenLabs solo la muestra una vez, "
                           "al crearla. Crea una clave nueva (Create API Key), cópiala en ese momento y pégala aquí.")
        voces = self._voces_api(clave, forzar=True)
        d = self._cargar()
        for ag in (AGENTES_VOZ if ambas else [agente]):
            viejo = d["claves"].get(ag)
            d["claves"][ag] = clave
            if viejo and viejo != clave:
                d["voces"].pop(ag, None)  # otra cuenta: sus voces pueden ser distintas
        self._guardar(d)
        return {"voces": len(voces), "agentes": list(AGENTES_VOZ) if ambas else [agente]}

    def desconectar(self, agente: str = "") -> dict:
        d = self._cargar()
        for ag in ([_agente(agente)] if agente else list(AGENTES_VOZ)):
            d["claves"].pop(ag, None)
        self._guardar(d)
        return {"ok": True}

    def _voz_de(self, agente: str, d: dict, voces: list[dict]) -> dict:
        vid = d["voces"].get(agente)
        v = next((x for x in voces if x["id"] == vid), None)
        if v:
            return v
        if not voces:
            raise ErrorVoz("Esa cuenta de ElevenLabs no tiene voces disponibles.")
        # por defecto: Vera la primera voz femenina, Ana la segunda (o la primera que haya)
        fem = [x for x in voces if "female" in x["desc"].lower()] or voces
        return fem[min(1 if agente == "ana" else 0, len(fem) - 1)]

    # ------------------------------------------------------------ motor propio (Mi Estudio de Voz)
    def motor(self, agente: str, d: dict | None = None) -> str:
        d = d or self._cargar()
        m = d["motor"].get(agente)
        if m in ("elevenlabs", "estudio"):
            return m
        return "elevenlabs" if self._clave(agente, d) else "estudio"

    def elegir_motor(self, agente: str, motor: str) -> dict:
        agente = _agente(agente)
        if motor not in ("elevenlabs", "estudio"):
            raise ErrorVoz("El motor debe ser «estudio» (Mi Estudio de Voz, gratis) o «elevenlabs».")
        if motor == "estudio" and not self.estudio:
            raise ErrorVoz("Mi Estudio de Voz no está disponible en este servidor.")
        d = self._cargar()
        d["motor"][agente] = motor
        self._guardar(d)
        return {"agente": agente, "motor": motor}

    def _voz_estudio(self, agente: str, d: dict) -> dict:
        defecto = "casa_energia" if agente == "ana" else "casa_narrador"
        try:
            return self.estudio.buscar_voz(d["voz_estudio"].get(agente) or defecto)
        except Exception:  # noqa: BLE001 - voz borrada: volver a la de fábrica
            return self.estudio.buscar_voz(defecto)

    def elegir_voz(self, agente: str, voz: str) -> dict:
        agente = _agente(agente)
        d = self._cargar()
        if self.motor(agente, d) == "estudio":
            try:
                v = self.estudio.buscar_voz(voz)
            except Exception as e:  # noqa: BLE001
                raise ErrorVoz(str(e)) from None
            d["voz_estudio"][agente] = v["id"]
            self._guardar(d)
            return {"agente": agente, "voz": v, "motor": "estudio"}
        voces = self._voces_api(self._clave_ok(agente))
        q = str(voz or "").strip().lower()
        v = next((x for x in voces if x["id"].lower() == q or x["nombre"].lower() == q), None) or \
            next((x for x in voces if q and q in x["nombre"].lower()), None)
        if not v:
            raise ErrorVoz(f"No encontré la voz «{voz}». Voces disponibles: " + ", ".join(x["nombre"] for x in voces[:30]))
        d = self._cargar()
        d["voces"][agente] = v["id"]
        self._guardar(d)
        return {"agente": agente, "voz": v}

    def generar(self, agente: str, texto: str, titulo: str = "", modelo: str = "") -> dict:
        agente = _agente(agente)
        texto = limpiar_md(texto)
        if not texto:
            raise ErrorVoz("Escribe el texto que quieres convertir en voz.")
        if len(texto) > MAX_TEXTO:
            raise ErrorVoz(f"El texto es muy largo ({len(texto)} letras). El máximo por audio es {MAX_TEXTO}: divídelo en partes.")
        d = self._cargar()
        if self.motor(agente, d) == "estudio":
            return self._generar_estudio(agente, texto, titulo, d)
        modelo = modelo if modelo in MODELOS else "eleven_multilingual_v2"
        clave = self._clave_ok(agente, d)
        voz = self._voz_de(agente, d, self._voces_api(clave))
        r = self._pedir("POST", f"/v1/text-to-speech/{voz['id']}?output_format=mp3_44100_128", clave,
                        json={"text": texto, "model_id": modelo}, timeout=150)
        if "audio" not in r.headers.get("content-type", "audio/mpeg"):
            raise ErrorVoz("ElevenLabs no devolvió un audio. Intenta de nuevo.")
        aid = secrets.token_hex(6)
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / f"{aid}.mp3").write_bytes(r.content)
        audio = {"id": aid, "agente": agente, "titulo": (str(titulo or "").strip() or texto[:60])[:120], "letras": len(texto),
                 "voz": voz["nombre"], "modelo": modelo, "creado": datetime.now().isoformat(timespec="seconds"),
                 "kb": round(len(r.content) / 1024)}
        d = self._cargar()
        d["audios"].append(audio)
        for viejo in d["audios"][:-MAX_AUDIOS]:
            (self.dir / f"{viejo['id']}.mp3").unlink(missing_ok=True)
        d["audios"] = d["audios"][-MAX_AUDIOS:]
        self._guardar(d)
        return audio

    def _generar_estudio(self, agente: str, texto: str, titulo: str, d: dict) -> dict:
        voz = self._voz_estudio(agente, d)
        try:
            r = self.estudio.generar(texto, voz["id"], titulo=titulo, origen=AGENTES_VOZ[agente])
        except Exception as e:  # noqa: BLE001 - ErrorEstudio u otro: se muestra tal cual
            raise ErrorVoz(str(e)) from None
        datos = self.estudio.ruta(r["id"]).read_bytes()
        aid = r["id"]
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / f"{aid}.mp3").write_bytes(datos)
        audio = {"id": aid, "agente": agente, "titulo": r["titulo"], "letras": r["letras"], "voz": voz["nombre"],
                 "modelo": "estudio", "creado": r["creado"], "kb": r["kb"], "segundos": r["segundos"], "srt": True}
        d = self._cargar()
        d["audios"].append(audio)
        for viejo in d["audios"][:-MAX_AUDIOS]:
            (self.dir / f"{viejo['id']}.mp3").unlink(missing_ok=True)
        d["audios"] = d["audios"][-MAX_AUDIOS:]
        self._guardar(d)
        return audio

    def borrar_audio(self, aid: str) -> dict:
        d = self._cargar()
        a = next((x for x in d["audios"] if x["id"] == aid), None)
        if not a:
            raise ErrorVoz("Ese audio ya no existe.")
        d["audios"] = [x for x in d["audios"] if x["id"] != aid]
        (self.dir / f"{aid}.mp3").unlink(missing_ok=True)
        self._guardar(d)
        return a

    def ruta_audio(self, aid: str) -> Path | None:
        if not re.fullmatch(r"[0-9a-f]{12}", aid or ""):
            return None
        p = self.dir / f"{aid}.mp3"
        return p if p.exists() else None

    def audio(self, aid: str) -> dict | None:
        return next((x for x in self._cargar()["audios"] if x["id"] == aid), None)

    def estado(self, con_api: bool = True) -> dict:
        d = self._cargar()
        res = {"desde_variable": bool(os.environ.get("ELEVENLABS_API_KEY", "").strip()), "audios": list(reversed(d["audios"])),
               "modelos": list(MODELOS.items()), "agentes": {}, "estudio": None}
        if self.estudio:
            es = self.estudio.estado()
            res["estudio"] = {"modelo": es["modelo"], "progreso": es["progreso"], "error": es["error"], "voces": es["voces"]}
        claves = {ag: self._clave(ag, d) for ag in AGENTES_VOZ}
        for ag, clave in claves.items():
            otra = next(o for o in AGENTES_VOZ if o != ag)
            e = {"conectado": bool(clave), "clave_fin": clave[-4:] if clave else "", "misma": bool(clave) and clave == claves[otra],
                 "voces": [], "voz": None, "uso": None, "error": "", "motor": self.motor(ag, d) if self.estudio else "elevenlabs",
                 "voz_estudio": self._voz_estudio(ag, d) if self.estudio else None}
            if clave and con_api:
                try:
                    e["voces"] = self._voces_api(clave)
                    e["voz"] = self._voz_de(ag, d, e["voces"])
                    e["uso"] = self._uso(clave)
                except ErrorVoz as err:
                    e["error"] = str(err)
            res["agentes"][ag] = e
        res["conectado"] = any(e["conectado"] for e in res["agentes"].values())
        return res

    def texto(self) -> str:
        e = self.estado()
        partes = []
        for ag, x in e["agentes"].items():
            n = AGENTES_VOZ[ag]
            if x["motor"] == "estudio":
                partes.append(f"{n}: usa Mi Estudio de Voz (motor propio y gratis, sin créditos). Voz: {x['voz_estudio']['nombre']} "
                              f"({x['voz_estudio']['desc']}). Voces en español: "
                              + "; ".join(v["nombre"] for v in e["estudio"]["voces"] if v["idioma"] == "es"))
                continue
            if not x["conectado"]:
                partes.append(f"{n}: ElevenLabs no conectado (el usuario lo conecta en Mi Oficina → {n} → «🎙️ Voz»; nunca le pidas la clave por el chat).")
                continue
            if x["error"]:
                partes.append(f"{n}: conectado, pero hay un problema: {x['error']}")
                continue
            u = x["uso"]
            partes.append(f"{n}: conectado{' (misma cuenta que la otra)' if x['misma'] else ''}. Voz: {x['voz']['nombre']} ({x['voz']['desc']})."
                          + (f" Créditos usados: {u['usados']:,} de {u['limite']:,} (plan {u['plan']})." if u and u.get("limite") else "")
                          + " Voces disponibles: " + "; ".join(f"{v['nombre']} ({v['desc']})" for v in x["voces"][:30]))
        if e["audios"]:
            partes.append("Últimos audios: " + "; ".join(f"«{x['titulo']}» de {AGENTES_VOZ.get(x['agente'], x['agente'])}" for x in e["audios"][:8]))
        return "\n".join(partes)


def _agente(a) -> str:
    a = str(a or "").strip().lower()
    if a not in AGENTES_VOZ:
        raise ErrorVoz("La voz con ElevenLabs es solo para Vera (vera) y Ana (ana).")
    return a
