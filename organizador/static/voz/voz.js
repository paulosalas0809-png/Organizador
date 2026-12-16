"use strict";
// «Mi Estudio de Voz»: texto a voz con el motor propio del servidor (sin servicios externos)

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function guardar(k, v) { try { localStorage.setItem("ev-" + k, JSON.stringify(v)); } catch (e) {} }
function leer(k, d) { try { const v = localStorage.getItem("ev-" + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("ver"); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove("ver"), 3000); }

async function api(ruta, cuerpo) {
  const op = cuerpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) };
  let r;
  try { r = await fetch(ruta, op); } catch (e) { throw new Error("Sin conexión. Revisa tu internet."); }
  if (r.status === 401) { location.href = "/voz/entrar"; throw new Error("Sesión cerrada"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Algo salió mal");
  return j;
}

let st = null, tab = leer("tab", "crear"), filtro = leer("filtro", "es"), ultimo = null, ocupado = false;
const borrador = { texto: leer("texto", ""), titulo: "", voz: leer("voz", ""), velocidad: leer("vel", 1), idioma: "", subtitulos: leer("srt", true) };
const IDIOMA_NOMBRE = { "es": "español", "en-us": "inglés", "en-gb": "inglés británico", "pt-br": "portugués", "fr-fr": "francés", "it": "italiano" };

function fecha(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString("es-PE", { day: "numeric", month: "short" }) + " · " + d.toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit" });
}
function dur(s) { s = Math.round(s || 0); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min` : `${s} s`; }
function estimar(t, vel) { const p = (t.trim().match(/\S+/g) || []).length; return p / 2.6 / (vel || 1); }
function vozActual() { return (st.voces || []).find((v) => v.id === (borrador.voz || st.favorita)) || st.voces[0]; }

async function cargar() {
  try { st = await api("/api/voz"); } catch (e) { $("#ev-cuerpo").innerHTML = `<div class="card"><p class="vacio">${esc(e.message)}</p></div>`; return; }
  pintar();
  if (st.modelo !== "listo" && st.modelo !== "error") setTimeout(cargar, 4000);
}

function aviso() {
  if (!st || st.modelo === "listo") return "";
  if (st.modelo === "error") return `<div class="ev-aviso error">${esc(st.error)} <button class="btn chico sec" data-acc="reintentar">Reintentar</button></div>`;
  return `<div class="ev-aviso">⚙️ Preparando tu motor de voz por primera vez (se descarga una sola vez, unos 120 MB): ${st.progreso || 0}%.
    Puedes escribir tu texto mientras tanto.<i style="--p:${st.progreso || 0}%"></i></div>`;
}

function opcionesVoz(sel) {
  const grupos = [["casa", "Voces de la casa (español)"], ["mia", "Mis voces"], ["base", "Voces base"]];
  return grupos.map(([t, n]) => {
    const vs = st.voces.filter((v) => v.tipo === t);
    return vs.length ? `<optgroup label="${n}">${vs.map((v) => `<option value="${esc(v.id)}"${v.id === sel ? " selected" : ""}>${esc(v.nombre)} · ${esc(v.desc)}</option>`).join("")}</optgroup>` : "";
  }).join("");
}

function vistaCrear() {
  const v = vozActual(), idi = borrador.idioma || v.idioma, n = borrador.texto.length;
  const res = ultimo ? `<div class="card ev-resultado"><h2>🎧 ${esc(ultimo.titulo)}</h2>
      <audio controls autoplay src="/voz/audio/${ultimo.id}.mp3"></audio>
      <div class="ev-res-info">Voz ${esc(ultimo.voz)} · ${dur(ultimo.segundos)} · listo en ${ultimo.tardo} s</div>
      <div class="ev-res-acc"><a class="btn chico" href="/voz/audio/${ultimo.id}.mp3?descargar=1">⬇ Descargar MP3</a>
        ${ultimo.subtitulos ? `<a class="btn chico sec" href="/voz/audio/${ultimo.id}.srt">⬇ Subtítulos (.srt)</a>` : ""}</div></div>` : "";
  return `<div class="ev-crear">
    <div class="card"><h2>Texto a voz</h2><p class="sub">Escribe o pega lo que quieres que se narre. Para un Short de 1 minuto: unas 150 a 170 palabras.</p>
      <input type="text" id="ev-titulo" maxlength="120" placeholder="Nombre del audio (opcional)" value="${esc(borrador.titulo)}" aria-label="Nombre del audio">
      <textarea class="ev-texto" id="ev-texto" maxlength="${st.max_texto}" placeholder="¿Sabías que…?" aria-label="Texto">${esc(borrador.texto)}</textarea>
      <div class="ev-pie"><span id="ev-cuenta">${n} / ${st.max_texto} letras · ≈ ${dur(estimar(borrador.texto, borrador.velocidad))}</span>
        <span><button class="btn chico sec" data-acc="pausa" title="Inserta un silencio de casi 1 segundo">+ [pausa]</button>
        <button class="btn chico sec" data-acc="limpiar">Borrar texto</button></span></div>
    </div>
    <div class="card ev-ajustes">
      <label class="ev-l" for="ev-voz">Voz</label>
      <select id="ev-voz">${opcionesVoz(v.id)}</select>
      <button class="btn chico sec ev-muestra-btn" data-acc="muestra" data-id="${esc(v.id)}">▶ Escuchar esta voz</button>
      <div id="ev-muestra"></div>
      <label class="ev-l" for="ev-vel">Velocidad</label>
      <div class="ev-rango"><input type="range" id="ev-vel" min="0.7" max="1.4" step="0.05" value="${borrador.velocidad}"><b id="ev-vel-t">${Number(borrador.velocidad).toFixed(2)}×</b></div>
      <label class="ev-l" for="ev-idioma">Idioma del texto</label>
      <select id="ev-idioma">${st.idiomas.map(([k, t]) => `<option value="${k}"${k === idi ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>
      <label class="ev-check"><input type="checkbox" id="ev-srt"${borrador.subtitulos ? " checked" : ""}> Crear subtítulos (.srt) para CapCut</label>
      <button class="btn ev-generar" data-acc="generar"${ocupado ? " disabled" : ""}>${ocupado ? "Generando…" : "🎙️ Generar audio"}</button>
    </div>
  </div>${res}`;
}

function vistaVoces() {
  const vs = st.voces.filter((v) => filtro === "todas" || (filtro === "es" ? v.idioma === "es" : v.tipo === "mia"));
  const base = Object.values(st.base || []);
  const opBase = (sel) => base.map((b) => `<option value="${esc(b.id)}"${b.id === sel ? " selected" : ""}>${esc(b.nombre)} · ${esc(b.desc)}</option>`).join("");
  return `<div class="card"><h2>Voces</h2><p class="sub">Toca ▶ para escuchar una muestra y «Usar» para elegirla. La voz con borde naranja es tu favorita.</p>
    <div class="ev-filtros">${[["es", "En español"], ["mia", "Mis voces"], ["todas", "Todas"]].map(([k, t]) => `<button class="${filtro === k ? "on" : ""}" data-acc="filtro" data-id="${k}">${t}</button>`).join("")}</div>
    <div class="ev-voces">${vs.map((v) => `<div class="ev-voz${v.id === st.favorita ? " fav" : ""}">
        <span class="ev-tag ${v.tipo}">${v.tipo === "casa" ? "De la casa" : v.tipo === "mia" ? "Mía" : "Base · " + esc(IDIOMA_NOMBRE[v.idioma] || v.idioma)}</span>
        <b>${esc(v.nombre)}</b><small>${esc(v.desc)}${v.receta ? `<br>${esc(v.receta)}` : ""}</small>
        <div class="ev-voz-acc"><button class="btn chico sec" data-acc="muestra" data-id="${esc(v.id)}" data-donde="v-${esc(v.id)}">▶ Escuchar</button>
          <button class="btn chico" data-acc="usar" data-id="${esc(v.id)}">Usar</button>
          ${v.tipo === "mia" ? `<button class="btn chico sec" data-acc="borrar-voz" data-id="${esc(v.id)}">Borrar</button>` : ""}</div>
        <div id="v-${esc(v.id)}"></div></div>`).join("") || `<p class="vacio">Aún no creaste voces. Crea la tuya abajo.</p>`}</div></div>
  <div class="card"><h2>✨ Crear mi voz</h2><p class="sub">Mezcla dos voces base: el resultado es una voz nueva y única, solo tuya. Por ejemplo, Alex con Onyx da un narrador grave en español.</p>
    <form id="ev-form-voz">
      <label class="ev-l" for="ev-nv">Nombre</label><input type="text" id="ev-nv" name="nombre" maxlength="40" required placeholder="Ej. Narrador ANIME ZONE">
      <div class="ev-mezcla"><div><label class="ev-l">Voz A</label><select name="a">${opBase("em_alex")}</select></div>
        <div><label class="ev-l">Voz B</label><select name="b">${opBase("am_onyx")}</select></div></div>
      <label class="ev-l">Cuánto de la voz A</label>
      <div class="ev-rango"><input type="range" name="peso" min="0" max="100" step="5" value="60" id="ev-peso"><b id="ev-peso-t">60%</b></div>
      <label class="ev-l">Idioma en que hablará</label>
      <select name="idioma">${st.idiomas.map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join("")}</select>
      <label class="ev-l">Descripción (opcional)</label><input type="text" name="desc" maxlength="80" placeholder="Ej. grave y épico, para lore">
      <button class="btn ev-generar" type="submit">Crear voz</button>
    </form></div>`;
}

function vistaHistorial() {
  const as = st.audios || [];
  return `<div class="card"><h2>Historial</h2><p class="sub">Tus últimos ${as.length} audios (se guardan los 80 más recientes), incluidos los que hicieron Vera y Ana.</p>
    ${as.length ? `<ul class="ev-lista">${as.map((a) => `<li class="ev-audio">
      <div class="ev-audio-cab"><b>${esc(a.titulo)}</b><small>${esc(fecha(a.creado))} · ${esc(a.voz)} · ${dur(a.segundos)}${a.origen && a.origen !== "estudio" ? ` · hecho por ${esc(a.origen)}` : ""}</small></div>
      <audio controls preload="none" src="/voz/audio/${a.id}.mp3"></audio>
      <p>${esc(a.texto)}</p>
      <div class="ev-res-acc"><a class="btn chico" href="/voz/audio/${a.id}.mp3?descargar=1">⬇ MP3</a>
        ${a.subtitulos ? `<a class="btn chico sec" href="/voz/audio/${a.id}.srt">⬇ Subtítulos</a>` : ""}
        <button class="btn chico sec" data-acc="reusar" data-id="${a.id}">Reusar texto</button>
        <button class="btn chico sec" data-acc="borrar-audio" data-id="${a.id}">Borrar</button></div></li>`).join("")}</ul>`
      : `<p class="vacio">Aún no hay audios. Ve a «Crear audio».</p>`}</div>`;
}

function vistaAyuda() {
  return `<div class="card ev-ayuda"><h2>Cómo usar tu estudio</h2>
    <ol><li>En <b>Crear audio</b>, pega tu guion (solo lo que se narra).</li>
      <li>Elige la <b>voz</b>, la <b>velocidad</b> y toca <b>Generar audio</b>.</li>
      <li>Descarga el <b>MP3</b> y los <b>subtítulos (.srt)</b>. En CapCut: importa el audio y, en Texto → Subtítulos, carga el archivo .srt.</li></ol>
    <h3>Trucos</h3>
    <ul><li>Escribe <b>[pausa]</b> donde quieras un silencio de casi 1 segundo (por ejemplo, antes del dato sorprendente).</li>
      <li>Cada punto, signo de pregunta o salto de línea hace una pausa natural.</li>
      <li>Escribe los números y siglas como se leen (por ejemplo «cinco hojas», no «5 hojas»), así suenan mejor.</li>
      <li>En <b>Voces → Crear mi voz</b> puedes mezclar dos voces para tener una voz propia para cada canal.</li></ul>
    <h3>Con tus agentes</h3>
    <ul><li>En <b>Mi Oficina → Vera o Ana → 🎙️ Voz</b>, elige «Mi Estudio de Voz» y ellas narran gratis con estas voces.</li>
      <li>En tu chat de Claude puedes pedir: «Vera, narra el guion de hoy con Mi Estudio de Voz».</li></ul>
    <h3>Bueno saber</h3>
    <ul><li>Todo funciona en tu propio servidor: no depende de ElevenLabs ni gasta créditos.</li>
      <li>El motor usa un modelo abierto (Kokoro, licencia Apache 2.0) que permite uso comercial: puedes monetizar tus videos.</li>
      <li>Si no lo usas por 10 minutos, el motor se apaga solo para ahorrar memoria del servidor; el siguiente audio tarda unos segundos más.</li></ul></div>`;
}

function pintar() {
  if (!st) return;
  $$("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  $("#ev-aviso").innerHTML = aviso();
  $("#ev-sub").textContent = st.modelo === "listo" ? `Tu motor de voz propio · ${st.voces.length} voces · gratis` : "Preparando el motor…";
  $("#ev-cuerpo").innerHTML = tab === "voces" ? vistaVoces() : tab === "historial" ? vistaHistorial() : tab === "ayuda" ? vistaAyuda() : vistaCrear();
}

$$("#ev-tabs, #ev-nav").forEach((n) => n.addEventListener("click", (e) => {
  const b = e.target.closest("[data-t]"); if (!b) return;
  tab = b.dataset.t; guardar("tab", tab); pintar(); window.scrollTo({ top: 0 });
}));

$("#ev-cuerpo").addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "ev-texto") { borrador.texto = t.value; guardar("texto", t.value); $("#ev-cuenta").textContent = `${t.value.length} / ${st.max_texto} letras · ≈ ${dur(estimar(t.value, borrador.velocidad))}`; }
  if (t.id === "ev-titulo") borrador.titulo = t.value;
  if (t.id === "ev-vel") { borrador.velocidad = Number(t.value); guardar("vel", borrador.velocidad); $("#ev-vel-t").textContent = borrador.velocidad.toFixed(2) + "×";
    $("#ev-cuenta").textContent = `${borrador.texto.length} / ${st.max_texto} letras · ≈ ${dur(estimar(borrador.texto, borrador.velocidad))}`; }
  if (t.id === "ev-peso") $("#ev-peso-t").textContent = t.value + "%";
});
$("#ev-cuerpo").addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "ev-voz") { borrador.voz = t.value; borrador.idioma = ""; guardar("voz", t.value); pintar(); }
  if (t.id === "ev-idioma") borrador.idioma = t.value;
  if (t.id === "ev-srt") { borrador.subtitulos = t.checked; guardar("srt", t.checked); }
});

$("#ev-aviso").addEventListener("click", (e) => { if (e.target.closest("[data-acc=reintentar]")) cargar(); });

$("#ev-cuerpo").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-acc]"); if (!b || b.disabled) return;
  const acc = b.dataset.acc, id = b.dataset.id;
  if (acc === "pausa") { const ta = $("#ev-texto"), p = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, p) + " [pausa] " + ta.value.slice(p); borrador.texto = ta.value; guardar("texto", ta.value); ta.focus(); return; }
  if (acc === "limpiar") { if (borrador.texto && !confirm("¿Borrar el texto?")) return; borrador.texto = ""; guardar("texto", ""); pintar(); return; }
  if (acc === "filtro") { filtro = id; guardar("filtro", id); pintar(); return; }
  if (acc === "muestra") {
    const caja = $("#" + (b.dataset.donde || "ev-muestra")); if (!caja) return;
    if (st.modelo !== "listo") { toast("El motor todavía se está preparando"); return; }
    b.disabled = true; b.textContent = "Preparando muestra…";
    caja.innerHTML = `<audio controls autoplay src="/voz/muestra/${encodeURIComponent(id)}.mp3"></audio>`;
    const au = caja.querySelector("audio");
    const listo = () => { b.disabled = false; b.textContent = "▶ Escuchar"; };
    au.addEventListener("canplay", listo, { once: true }); au.addEventListener("error", () => { listo(); toast("No se pudo crear la muestra"); }, { once: true });
    return;
  }
  if (acc === "usar") { try { const r = await api("/api/voz/favorita", { voz: id }); st = r.estado; borrador.voz = id; borrador.idioma = ""; guardar("voz", id);
    toast(`Usarás la voz ${r.res.nombre}`); tab = "crear"; guardar("tab", tab); pintar(); } catch (err) { toast(err.message); } return; }
  if (acc === "borrar-voz") { if (!confirm("¿Borrar esta voz? Los audios ya hechos se quedan.")) return;
    try { st = (await api(`/api/voz/voces/${id}/borrar`, {})).estado; toast("Voz borrada"); pintar(); } catch (err) { toast(err.message); } return; }
  if (acc === "borrar-audio") { if (!confirm("¿Borrar este audio?")) return;
    try { st = (await api(`/api/voz/audios/${id}/borrar`, {})).estado; if (ultimo && ultimo.id === id) ultimo = null; toast("Audio borrado"); pintar(); } catch (err) { toast(err.message); } return; }
  if (acc === "reusar") { const a = st.audios.find((x) => x.id === id); if (a) { borrador.texto = a.texto; borrador.voz = a.voz_id; borrador.titulo = a.titulo; guardar("texto", a.texto); tab = "crear"; pintar(); window.scrollTo({ top: 0 }); } return; }
  if (acc === "generar") {
    if (!borrador.texto.trim()) { toast("Escribe el texto primero"); $("#ev-texto").focus(); return; }
    ocupado = true; pintar();
    try {
      const r = await api("/api/voz/generar", { texto: borrador.texto, titulo: borrador.titulo, voz: vozActual().id, velocidad: borrador.velocidad,
        idioma: borrador.idioma, subtitulos: borrador.subtitulos });
      st = r.estado; ultimo = r.res; borrador.titulo = ""; toast("🎙️ ¡Audio listo!");
    } catch (err) { toast(err.message); if (/Preparando/.test(err.message)) setTimeout(cargar, 3000); }
    ocupado = false; pintar();
  }
});

$("#ev-cuerpo").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (e.target.id !== "ev-form-voz") return;
  const d = Object.fromEntries(new FormData(e.target)), b = e.target.querySelector("[type=submit]");
  b.disabled = true;
  try { const r = await api("/api/voz/voces", d); st = r.estado; filtro = "mia"; guardar("filtro", filtro); toast(`Voz «${r.res.nombre}» creada. Toca ▶ para escucharla`); pintar(); }
  catch (err) { toast(err.message); b.disabled = false; }
});

cargar();
