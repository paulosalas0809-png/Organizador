"use strict";
// «Mi Oficina IA»: 8 agentes con escritorio, tareas, entregas y chat. El trabajo lo hace Claude por el conector.

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ico = (n) => `<svg class="ic"><use href="#i-${n}"/></svg>`;
function guardar(k, v) { try { localStorage.setItem("of-" + k, JSON.stringify(v)); } catch (e) {} }
function leer(k, d) { try { const v = localStorage.getItem("of-" + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("ver"); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove("ver"), 2800); }

async function api(ruta, cuerpo) {
  const op = cuerpo === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) };
  let r;
  try { r = await fetch(ruta, op); } catch (e) { throw new Error("Sin conexión. Revisa tu internet."); }
  if (r.status === 401) { location.href = "/oficina/entrar"; throw new Error("Sesión cerrada"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Algo salió mal");
  return j;
}

let of = leer("estado", null);
let tab = leer("tab", "oficina");
let sel = leer("sel", "vera");
let subtab = "resumen";
let abierta = null;          // entrega expandida
let conector = null;
let voz = null;              // estado de ElevenLabs
let vozCargando = false;
const vozTexto = {};          // texto pendiente por agente
const CON_VOZ = ["vera", "ana"];

const ESTADO = {
  trabajando: { t: "Trabajando", c: "#22c55e", b: "⌨️" }, revision: { t: "Para revisar", c: "#f59e0b", b: "📬" },
  alerta: { t: "Aviso", c: "#ef4444", b: "⚠️" }, encargos: { t: "Con encargos", c: "#60a5fa", b: "📝" },
  libre: { t: "Libre", c: "#a5b4fc", b: "☕" }, pausa: { t: "En pausa", c: "#94a3b8", b: "💤" },
};

async function cargar(forzar) {
  try { of = await api("/api/oficina" + (forzar ? "?forzar=1" : "")); guardar("estado", of); pintar(); }
  catch (e) { if (!of) $("#of-cuerpo").innerHTML = `<div class="card"><p class="vacio">${esc(e.message)}</p></div>`; else toast(e.message); }
}
async function accion(ruta, cuerpo, msg) {
  try { const r = await api(ruta, cuerpo); of = r.estado; guardar("estado", of); pintar(); if (msg) toast(msg); return r.res || {}; }
  catch (e) { toast(e.message); return null; }
}

const agente = (id) => of.agentes.find((a) => a.id === id) || of.agentes[0];
const fecha = (iso) => { try { const d = new Date(iso); return d.toLocaleDateString("es-PE", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } };

// ---------------------------------------------------------------- markdown mínimo (seguro)
function md(texto) {
  const lineas = String(texto || "").split("\n");
  let html = "", lista = null, tabla = [];
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const cerrarLista = () => { if (lista) { html += `</${lista}>`; lista = null; } };
  const cerrarTabla = () => {
    if (!tabla.length) return;
    const filas = tabla.filter((f) => !/^\s*\|?\s*:?-{2,}/.test(f)).map((f) => f.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim()));
    html += `<div class="of-tabla"><table>${filas.map((f, i) => `<tr>${f.map((c) => i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join("")}</tr>`).join("")}</table></div>`;
    tabla = [];
  };
  for (const l of lineas) {
    if (/^\s*\|.*\|\s*$/.test(l)) { cerrarLista(); tabla.push(l); continue; }
    cerrarTabla();
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)/))) { cerrarLista(); const n = Math.min(4, m[1].length + 2); html += `<h${n}>${inline(m[2])}</h${n}>`; }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (lista !== "ul") { cerrarLista(); html += "<ul>"; lista = "ul"; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (lista !== "ol") { cerrarLista(); html += "<ol>"; lista = "ol"; } html += `<li>${inline(m[1])}</li>`; }
    else if (/^\s*(---|\*\*\*)\s*$/.test(l)) { cerrarLista(); html += "<hr>"; }
    else if (l.trim()) { cerrarLista(); html += `<p>${inline(l)}</p>`; }
    else cerrarLista();
  }
  cerrarLista(); cerrarTabla();
  return html;
}

// ---------------------------------------------------------------- prompts para Claude
function promptAgente(a) {
  if (a.id === "tomas") return "Usa el conector «Mi Oficina IA». Tomás: mira mis pendientes reales con reporte_pendientes, arma un plan para hoy por orden de urgencia y entrégalo con entregar_trabajo. Luego haz sus tareas «Por hacer».";
  if (a.id === "leo") return "Usa el conector «Mi Oficina IA». Luis: revisa reporte_colegio, explícame los movimientos de hoy y de la semana del colegio, cómo va el mes frente al anterior, con alertas y 3 acciones concretas, y entrégalo con entregar_trabajo. Luego haz sus tareas «Por hacer».";
  if (a.id === "lucia") return "Usa el conector «Mi Oficina IA». Lucía: revisa reporte_finanzas, explícame cómo van mis finanzas personales (hoja FINANZAS PAULO) con alertas y 3 acciones concretas, y entrégalo con entregar_trabajo. Luego haz sus tareas «Por hacer».";
  return `Usa el conector «Mi Oficina IA». Pon a trabajar a ${a.nombre} (${a.id}, ${a.rol}): mira sus tareas con ver_agente, toma las «Por hacer», hazlas de verdad (busca en la web si hace falta) y entrega cada una con entregar_trabajo. Contesta también sus mensajes.`;
}
const PROMPT_TODOS = "Usa el conector «Mi Oficina IA». Pon a trabajar a toda la oficina: revisa ver_oficina, haz una tarea «Por hacer» de cada agente (Tomás con reporte_pendientes y Lucía con reporte_finanzas), entrega cada trabajo con entregar_trabajo y al final dame un resumen de lo que entregó cada uno.";
const urlClaude = (p) => "https://claude.ai/new?q=" + encodeURIComponent(p);

// ---------------------------------------------------------------- dibujo de la oficina (piso isométrico con zonas)
// Zonas: escritorios (madera), jardín con árbol, sala con sofá, ping-pong y cafetería.
// Cada agente va a una zona según su estado: trabaja en su escritorio, espera tu revisión en el café,
// pasea por el jardín o juega ping-pong si está libre, y duerme en el sofá si está en pausa.
const T = 44, OX = 250, OY = 44, W = 20, D = 11, H = 82;
const iso = (x, y, z = 0) => [+((x - y) * T / 2 + OX).toFixed(1), +((x + y) * T / 4 + OY - z).toFixed(1)];
const P = (...p) => p.map((q) => q.join(",")).join(" ");
const M_PISO = `matrix(${T / 2} ${T / 4} ${-T / 2} ${T / 4} ${OX} ${OY})`;   // coordenadas del piso (x, y)
const M_FONDO = `matrix(${T / 2} ${T / 4} 0 -1 ${OX} ${OY})`;               // pared del fondo (x, altura)
const M_IZQ = `matrix(${-T / 2} ${T / 4} 0 -1 ${OX} ${OY})`;                // pared izquierda (y, altura)
const NS = 'vector-effect="non-scaling-stroke"';
function caja(x, y, w, d, h, z, c) {
  const a = iso(x, y + d, z), b = iso(x + w, y + d, z), cc = iso(x + w, y, z);
  const at = iso(x, y + d, z + h), bt = iso(x + w, y + d, z + h), ct = iso(x + w, y, z + h), dt = iso(x, y, z + h);
  return `<polygon points="${P(a, b, bt, at)}" fill="${c[0]}"/><polygon points="${P(b, cc, ct, bt)}" fill="${c[1]}"/><polygon points="${P(at, bt, ct, dt)}" fill="${c[2]}"/>`;
}
const losa = (x, y, w, d, z, c, extra = "") => `<polygon points="${P(iso(x, y, z), iso(x + w, y, z), iso(x + w, y + d, z), iso(x, y + d, z))}" fill="${c}" ${extra}/>`;

// secciones de la oficina: cada una tiene su zona con letrero, piso y escritorios
const SECCIONES = [
  { id: "fin", nombre: "Finanzas", emoji: "💰", c: "#16a34a", x0: 0.25, equipos: ["Finanzas", "Organización", "Colegio"], orden: ["leo", "lucia", "tomas"] },
  { id: "mkt", nombre: "Marketing", emoji: "📣", c: "#f97316", x0: 4.9, equipos: ["Marketing", "Monetización"], orden: ["nico", "sofia", "diego"] },
  { id: "cont", nombre: "Contenido automatizado", emoji: "🎬", c: "#8b5cf6", x0: 9.55, equipos: ["Contenido automatizado", "YouTube"], orden: ["vera", "ana"] },
];
const ANCHO_SEC = 4.35;
const seccionDe = (a) => SECCIONES.find((s) => s.equipos.includes(a.equipo)) || SECCIONES.find((s) => s.orden.includes(a.id)) || SECCIONES[1];
// en «Contenido» el puesto de abajo a la izquierda es el set de grabación
const huecos = (s) => [[s.x0 + 0.55, 1.0], [s.x0 + 2.45, 1.0], ...(s.id === "cont" ? [] : [[s.x0 + 0.55, 3.4]]), [s.x0 + 2.45, 3.4]];
let PUESTOS = [];
function repartirPuestos() {
  const libres = Object.fromEntries(SECCIONES.map((s) => [s.id, huecos(s)]));
  const orden = of.agentes.map((a, i) => [a, i]).sort(([a], [b]) => {
    const sa = seccionDe(a), sb = seccionDe(b), ia = sa.orden.indexOf(a.id), ib = sb.orden.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  PUESTOS = [];
  for (const [a, i] of orden) {
    let s = seccionDe(a);
    if (!libres[s.id].length) s = SECCIONES.find((q) => libres[q.id].length) || s;
    PUESTOS[i] = libres[s.id].shift() || [0.8 + i * 0.3, 5.6];
  }
}
// lugares fuera del escritorio: [x, y, altura del piso, movimiento]
const LUGARES = {
  revision: [[15.6, 8.4, 0, "taza"], [17.1, 8.4, 0, "taza"], [18.6, 8.4, 0, "taza"], [16.2, 9.6, 0, "taza"]],
  libre: [[5.65, 7.5, 0, "ping"], [8.75, 7.5, 0, "ping"], [15.7, 3.4, 7, "pasea"], [18.4, 2.0, 7, "pasea"], [4.9, 9.6, 0, "pasea"], [11.8, 5.9, 0, "pasea"], [8.8, 9.8, 0, "pasea"], [3.1, 5.9, 0, "pasea"]],
  pausa: [[1.55, 7.7, 5, "sofa"], [2.5, 7.7, 5, "sofa"], [3.45, 7.7, 5, "sofa"]],
};

// muñeco: los pies quedan en (0,0)
function persona(a, modo) {
  const pausa = a.estado === "pausa";
  const sent = modo === "escritorio" || modo === "sofa";
  const dy = sent ? 8 : 0;
  const look = a.look || {}, largo = look.pelo === "largo";
  let s = `<ellipse cx="0" cy="2" rx="11" ry="4" fill="rgba(15,23,42,.22)"/>`;
  if (!sent && look.short) s += `<rect x="-6.5" y="-12" width="4.5" height="12" rx="2" fill="${a.piel}"/><rect x="2" y="-12" width="4.5" height="12" rx="2" fill="${a.piel}"/>` +
    `<path d="M-8.3 -11h16.6v6.5h-7.2l-1.1 -2.2l-1.1 2.2h-7.2z" fill="#111827"/><path d="M-8.3 -9.6h16.6" stroke="#374151" stroke-width=".7"/>` +
    `<rect x="-8.5" y="-2.5" width="7.5" height="3.5" rx="1.7" fill="#f8fafc" stroke="#cbd5e1" stroke-width=".6"/><rect x="1" y="-2.5" width="7.5" height="3.5" rx="1.7" fill="#f8fafc" stroke="#cbd5e1" stroke-width=".6"/>`;
  else if (!sent) {
    const pan = look.pantalon || "#1f2937", zap = look.zapatillas || "#0f172a", borde = look.zapatillas ? ' stroke="#cbd5e1" stroke-width=".6"' : "";
    s += `<rect x="-7" y="-12" width="5.5" height="12" rx="2.2" fill="${pan}"/><rect x="1.5" y="-12" width="5.5" height="12" rx="2.2" fill="${pan}"/>` +
      `<rect x="-8.5" y="-2.5" width="7.5" height="3.5" rx="1.7" fill="${zap}"${borde}/><rect x="1" y="-2.5" width="7.5" height="3.5" rx="1.7" fill="${zap}"${borde}/>`;
  }
  else if (modo === "sofa") s += look.short ? `<rect x="-8" y="-5" width="16" height="7" rx="3" fill="${a.piel}"/><rect x="-8" y="-5" width="16" height="4" rx="2" fill="#111827"/>`
    : `<rect x="-8" y="-5" width="16" height="7" rx="3" fill="${look.pantalon || "#1f2937"}"/>`;
  // pelo largo: la parte de atrás va detrás del cuerpo
  if (largo) s += `<path d="M-11.5 ${-42 + dy}Q-14.5 ${-25 + dy} -13.5 ${-12 + dy}Q-7 ${-9 + dy} -3 ${-13 + dy}L3 ${-13 + dy}Q7 ${-9 + dy} 13.5 ${-12 + dy}Q14.5 ${-25 + dy} 11.5 ${-42 + dy}Z" fill="${a.pelo}"/>`;
  s += `<rect x="-10" y="${-30 + dy}" width="20" height="21" rx="8" fill="${a.color}"/>`;
  if (look.ropa === "jean") {
    // casaca de jean abierta con polo de rayas negras y blancas
    s += `<rect x="-3.6" y="${-29 + dy}" width="7.2" height="19.5" rx="1.5" fill="#f8fafc"/>`;
    for (let k = 0; k < 5; k++) s += `<rect x="-3.6" y="${-27.5 + dy + k * 3.8}" width="7.2" height="1.8" fill="#111827"/>`;
    s += `<path d="M-3.8 ${-30 + dy}l-3 5l2.5 1.2zM3.8 ${-30 + dy}l3 5l-2.5 1.2z" fill="#a9c6e8"/>` +
      `<circle cx="-5.8" cy="${-20 + dy}" r="1" fill="#e2e8f0"/><circle cx="5.8" cy="${-20 + dy}" r="1" fill="#e2e8f0"/>` +
      `<path d="M-8.5 ${-22 + dy}h3M5.5 ${-22 + dy}h3" stroke="#5b86b8" stroke-width=".9"/>`;
  } else if (look.ropa === "polera") {
    // polera: capucha caída detrás del cuello, cordones y bolsillo canguro
    s += `<path d="M-7 ${-30.5 + dy}q7 5 14 0q-1 3.5 -7 4q-6 -0.5 -7 -4z" fill="#e2d4b8"/>` +
      `<path d="M-2 ${-26 + dy}v5M2 ${-26 + dy}v5" stroke="#cdbb98" stroke-width="1" stroke-linecap="round"/>` +
      `<path d="M-5.5 ${-16 + dy}h11l-1.5 5h-8z" fill="#e6d9c0"/>` +
      `<rect x="-10" y="${-11.5 + dy}" width="20" height="2.5" rx="1.2" fill="#e2d4b8"/>`;
  } else if (look.ropa === "abrigo") {
    // abrigo largo gris abierto, camisa a cuadros blanco y negro y polo oscuro
    s += `<rect x="-5" y="${-29.5 + dy}" width="10" height="20.5" fill="#f1f5f9"/>`;
    for (let fy = 0; fy < 10; fy++) for (let fx = 0; fx < 5; fx++)
      if ((fx + fy) % 2) s += `<rect x="${-5 + fx * 2}" y="${-29.5 + dy + fy * 2.05}" width="2" height="2.05" fill="#1f2937"/>`;
    s += `<rect x="-2.2" y="${-29.5 + dy}" width="4.4" height="20.5" fill="#111827"/>` +
      `<path d="M-5 ${-30 + dy}l-3.2 6.5l3.2 2zM5 ${-30 + dy}l3.2 6.5l-3.2 2z" fill="${look.solapa || "#6b7280"}"/>` +
      `<path d="M-5 ${-24 + dy}v15M5 ${-24 + dy}v15" stroke="${look.solapa || "#6b7280"}" stroke-width="1"/>`;
  } else s += `<path d="M-4.5 ${-30 + dy}l4.5 5.5l4.5 -5.5z" fill="rgba(255,255,255,.6)"/>`;
  s += `<rect x="-10" y="${-30 + dy}" width="20" height="21" rx="8" fill="url(#of-luz-cuerpo)"/>`;
  // el abrigo largo baja hasta las rodillas cuando está de pie
  if (look.ropa === "abrigo" && !sent) s += `<path d="M-10.5 -12h6v8.5h-6.5z" fill="${a.color}"/><path d="M10.5 -12h-6v8.5h6.5z" fill="${a.color}"/>` +
    `<path d="M-10.5 -12h6v8.5h-6.5zM10.5 -12h-6v8.5h6.5z" fill="rgba(0,0,0,.08)"/>`;
  if (modo === "escritorio") s += `<g class="of-brazos"><rect x="-15" y="${-23 + dy}" width="7" height="5" rx="2.5" fill="${a.piel}"/><rect x="8" y="${-23 + dy}" width="7" height="5" rx="2.5" fill="${a.piel}"/></g>`;
  else s += `<rect x="-14.5" y="${-28 + dy}" width="5.5" height="15" rx="2.7" fill="${a.color}"/><rect x="9" y="${-28 + dy}" width="5.5" height="15" rx="2.7" fill="${a.color}"/>` +
    `<rect x="-14.5" y="${-28 + dy}" width="5.5" height="15" rx="2.7" fill="rgba(0,0,0,.14)"/><rect x="9" y="${-28 + dy}" width="5.5" height="15" rx="2.7" fill="rgba(0,0,0,.14)"/>` +
    `<circle cx="-11.7" cy="${-12.5 + dy}" r="2.7" fill="${a.piel}"/><circle cx="11.7" cy="${-12.5 + dy}" r="2.7" fill="${a.piel}"/>`;
  s += `<circle cx="0" cy="${-39 + dy}" r="10.5" fill="${a.piel}"/>` +
    (largo
      ? `<path d="M-11.3 ${-37 + dy}q0 -14.5 11.3 -14.5q11.3 0 11.3 14.5q-2 -7 -5.5 -9.5q-5 5.5 -15 4.5q-1 2.5 -2.1 5z" fill="${a.pelo}"/>` +
        `<path d="M-11.3 ${-38 + dy}Q-13 ${-26 + dy} -11.5 ${-15 + dy}L-7.5 ${-16 + dy}Q-9.5 ${-27 + dy} -8.5 ${-36 + dy}Z" fill="${a.pelo}"/>` +
        `<path d="M11.3 ${-38 + dy}Q13 ${-26 + dy} 11.5 ${-15 + dy}L7.5 ${-16 + dy}Q9.5 ${-27 + dy} 8.5 ${-36 + dy}Z" fill="${a.pelo}"/>` +
        `<path d="M-4 ${-49 + dy}q4 -1.5 9 1" stroke="rgba(255,255,255,.25)" stroke-width="1.4" fill="none" stroke-linecap="round"/>`
      : look.pelo === "flequillo"
      // pelo negro desordenado con flequillo que cae sobre la frente y tapa las orejas
      ? `<path d="M-12 ${-33 + dy}Q-13.5 ${-46 + dy} -6 ${-50.5 + dy}Q0 ${-54 + dy} 6.5 ${-50.5 + dy}Q13.5 ${-46 + dy} 12 ${-33 + dy}L9.5 ${-35 + dy}L9 ${-41 + dy}` +
        `L7 ${-42.5 + dy}L5.5 ${-40.5 + dy}L3.5 ${-43 + dy}L1.5 ${-40.8 + dy}L-0.5 ${-43.2 + dy}L-2.5 ${-40.8 + dy}L-4.5 ${-43 + dy}L-6.5 ${-41 + dy}L-8.5 ${-42.5 + dy}L-9.5 ${-35 + dy}Z" fill="${a.pelo}"/>` +
        `<path d="M-6 ${-49 + dy}q5 -2.5 11 0" stroke="rgba(255,255,255,.18)" stroke-width="1.4" fill="none" stroke-linecap="round"/>`
      : `<path d="M-11 ${-39 + dy}q0 -12.5 11 -12.5q11 0 11 12.5q-3 -6.5 -11 -6.5q-8 0 -11 6.5z" fill="${a.pelo}"/>`) +
    `<circle cx="-7.5" cy="${-35 + dy}" r="2" fill="#fb7185" opacity=".35"/><circle cx="7.5" cy="${-35 + dy}" r="2" fill="#fb7185" opacity=".35"/>`;
  s += pausa ? `<path d="M-6.2 ${-38 + dy}h4M2.2 ${-38 + dy}h4" stroke="#1e1b4b" stroke-width="1.6" stroke-linecap="round"/>`
    : `<circle cx="-3.7" cy="${-38 + dy}" r="1.7" fill="#1e1b4b"/><circle cx="3.7" cy="${-38 + dy}" r="1.7" fill="#1e1b4b"/>`;
  s += `<path d="M-3 ${-33.5 + dy}q3 2.4 6 0" stroke="#1e1b4b" stroke-width="1.3" fill="none" stroke-linecap="round"/>`;
  if (look.lentes) {
    const marco = look.marco || "#c9a08a", vidrio = look.vidrio || "rgba(255,255,255,.28)", r = look.marco ? 1 : 2.2, g = look.marco ? 1.5 : 1.1;
    s += `<g fill="${vidrio}" stroke="${marco}" stroke-width="${g}"><rect x="-7.8" y="${-41.2 + dy}" width="6.4" height="5" rx="${r}"/><rect x="1.4" y="${-41.2 + dy}" width="6.4" height="5" rx="${r}"/></g>` +
      `<path d="M-1.4 ${-39.4 + dy}h2.8" stroke="${marco}" stroke-width="1"/>`;
  }
  if (modo === "taza") s += `<rect x="9.5" y="-17" width="6" height="6.5" rx="1.5" fill="#fff" stroke="#92400e" stroke-width="1.2"/><path d="M15.5 -15.5q2.5 0 2.5 2t-2.5 2" stroke="#92400e" stroke-width="1.1" fill="none"/>`;
  if (pausa) s += `<text class="of-zz" x="10" y="${-50 + dy}" font-size="11" font-weight="800" fill="#6366f1">z</text>`;
  return s;
}

function etiqueta(a, px, py, anim) {
  const st = ESTADO[a.estado] || ESTADO.libre, on = sel === a.id, w = Math.round(a.nombre.length * 6 + 26);
  return `<g class="of-encima${on ? " sel" : ""}" data-ag="${a.id}" transform="translate(${px} ${py})"><g ${anim}>
    <g class="of-tag"><rect x="${-w / 2}" y="-9" width="${w}" height="17" rx="8.5" fill="${on ? "#4338ca" : "rgba(15,23,42,.86)"}"/>
      <circle cx="${-w / 2 + 9}" cy="-0.5" r="3.3" fill="${st.c}"/>
      <text x="7" y="3.4" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">${esc(a.nombre)}</text></g>
    <g class="of-globo"><circle cx="${w / 2 + 9}" cy="-0.5" r="9.5" fill="#fff" stroke="${st.c}" stroke-width="2"/><text x="${w / 2 + 9}" y="3.3" text-anchor="middle" font-size="10">${st.b}</text></g>
  </g></g>`;
}

function escritorio(a, i, aqui) {
  const [x, y] = PUESTOS[i], on = sel === a.id, trab = aqui && a.estado === "trabajando";
  let s = `<g class="of-puesto${on ? " sel" : ""}" data-ag="${a.id}" role="button" tabindex="0" aria-label="${esc(a.nombre)}, ${esc(a.rol)}">`;
  s += losa(x - 0.2, y - 0.75, 1.9, 2.0, 0.5, a.color, `class="of-alfombra" opacity="${on ? ".38" : ".14"}"`);
  // silla (si el agente no está, queda corrida hacia atrás)
  const sy = aqui ? y - 0.45 : y - 0.6;
  s += caja(x + 0.5, sy, 0.5, 0.42, 6, 0, ["#334155", "#1e293b", "#475569"]) + caja(x + 0.5, sy - 0.1, 0.5, 0.1, 13, 6, ["#1e293b", "#0f172a", "#334155"]);
  if (aqui) { const [px, py] = iso(x + 0.75, y - 0.05); s += `<g class="of-persona${trab ? " trab" : ""}" transform="translate(${px} ${py})">${persona(a, "escritorio")}</g>`; }
  // escritorio blanco con pantalla, taza y planta
  s += caja(x, y + 0.2, 1.5, 0.78, 14, 0, ["#e2e8f0", "#cbd5e1", "#f8fafc"]);
  s += caja(x + 0.35, y + 0.36, 0.8, 0.08, 13, 14, ["#0f172a", "#1e293b", "#334155"]);
  const [mx, my] = iso(x + 0.75, y + 0.44, 21);
  s += `<rect class="of-luz${trab ? " on" : ""}" x="${mx - 13}" y="${my - 6}" width="26" height="9.5" rx="2" fill="${trab ? "#38bdf8" : aqui ? "#334155" : "#1e293b"}" opacity=".9"/>`;
  s += `<text x="${mx}" y="${my + 2}" text-anchor="middle" font-size="7" opacity="${aqui ? 1 : .45}">${a.emoji}</text>`;
  const [tx, ty] = iso(x + 1.28, y + 0.62, 14);
  s += `<rect x="${tx - 2.5}" y="${ty - 5}" width="5" height="5" rx="1" fill="${a.color}"/>`;
  return s + "</g>";
}

function planta(x, y, z = 0, g = 1) {
  const [px, py] = iso(x, y, z);
  return caja(x - 0.2, y - 0.2, 0.4, 0.4, 10, z, ["#e2e8f0", "#cbd5e1", "#f8fafc"]) +
    `<circle cx="${px}" cy="${py - 21 * g}" r="${10 * g}" fill="#15803d"/><circle cx="${px - 5 * g}" cy="${py - 26 * g}" r="${7 * g}" fill="#22c55e"/><circle cx="${px + 5 * g}" cy="${py - 25 * g}" r="${6 * g}" fill="#16a34a"/>`;
}
const arbusto = (x, y, z) => { const [px, py] = iso(x, y, z); return `<circle cx="${px}" cy="${py - 6}" r="8" fill="#15803d"/><circle cx="${px - 2.5}" cy="${py - 8.5}" r="4.5" fill="#22c55e"/>`; };

function jardin() {
  let s = caja(14.8, 0.9, 4.3, 3.8, 7, 0, ["#a16207", "#854d0e", "#4ade80"]);
  s += `<g transform="${M_PISO}"><rect x="15.05" y="1.15" width="3.8" height="3.3" rx=".3" fill="#45c46f"/>`;
  for (let k = 0; k < 4; k++) s += `<rect x="15.05" y="${1.15 + k * 0.85}" width="3.8" height=".42" fill="#4fd37c"/>`;
  s += `</g>`;
  // el piso del jardín está a 7 px: lo subimos moviendo el grupo
  s = s.replace(`<g transform="${M_PISO}">`, `<g transform="translate(0 -7) ${M_PISO}">`);
  const [ex, ey] = iso(18.05, 3.75, 7);
  s += `<ellipse cx="${ex}" cy="${ey}" rx="17" ry="7.5" fill="#7dd3fc" stroke="#38bdf8" stroke-width="2"/><ellipse cx="${ex - 4}" cy="${ey - 1.5}" rx="5" ry="1.8" fill="#e0f2fe" opacity=".8"/>`;
  for (const [fx, fy, c] of [[15.4, 2.6, "#f472b6"], [15.7, 3.1, "#facc15"], [18.6, 1.8, "#fb7185"], [16.2, 4.2, "#a78bfa"]]) {
    const [px, py] = iso(fx, fy, 7); s += `<circle cx="${px}" cy="${py - 1}" r="2" fill="${c}"/>`;
  }
  return s;
}
function arbol() {
  const [cx, cy] = iso(16.9, 2.6, 7 + 26);
  return caja(16.76, 2.46, 0.28, 0.28, 26, 7, ["#92400e", "#78350f", "#a16207"]) +
    `<circle cx="${cx}" cy="${cy - 14}" r="24" fill="#166534"/><circle cx="${cx - 2}" cy="${cy - 17}" r="21" fill="#15803d"/>` +
    `<circle cx="${cx - 8}" cy="${cy - 24}" r="12" fill="#22c55e"/><circle cx="${cx + 9}" cy="${cy - 10}" r="9" fill="#16a34a"/><circle cx="${cx - 11}" cy="${cy - 28}" r="5" fill="#4ade80"/>`;
}
const banca = (x, y, w, d, z) => caja(x, y, w, d, 4, z + 3, ["#b45309", "#92400e", "#d97706"]) + caja(x + 0.05, y + 0.05, 0.08, 0.08, 3, z, ["#334155", "#1e293b", "#475569"]) + caja(x + w - 0.13, y + d - 0.13, 0.08, 0.08, 3, z, ["#334155", "#1e293b", "#475569"]);

function pingpong(jugando) {
  let s = "";
  for (const [lx, ly] of [[6.3, 7.1], [8.0, 7.1], [6.3, 7.8], [8.0, 7.8]]) s += caja(lx, ly, 0.08, 0.08, 7.5, 0, ["#334155", "#1e293b", "#475569"]);
  s += caja(6.2, 7.0, 2.0, 1.0, 1.5, 7.5, ["#1e3a8a", "#1e40af", "#2563eb"]);
  s += `<polyline points="${P(iso(6.2, 7.5, 9), iso(8.2, 7.5, 9))}" stroke="#fff" stroke-width="1" fill="none"/>`;
  s += `<polygon points="${P(iso(7.2, 7.0, 9), iso(7.2, 8.0, 9), iso(7.2, 8.0, 13.5), iso(7.2, 7.0, 13.5))}" fill="rgba(255,255,255,.75)" stroke="#e2e8f0" stroke-width=".6"/>`;
  if (jugando) {
    const a = iso(6.5, 7.5, 16), m = iso(7.2, 7.5, 26), b = iso(7.9, 7.5, 16);
    s += `<circle r="2.4" fill="#fb923c"><animate attributeName="cx" values="${a[0]};${m[0]};${b[0]};${m[0]};${a[0]}" dur="1.3s" repeatCount="indefinite"/>` +
      `<animate attributeName="cy" values="${a[1]};${m[1]};${b[1]};${m[1]};${a[1]}" dur="1.3s" repeatCount="indefinite"/></circle>`;
  }
  return s;
}

function sala() {
  const sofa = ["#4f46e5", "#3730a3", "#6366f1"], asiento = ["#6366f1", "#4f46e5", "#818cf8"];
  return caja(0.75, 7.0, 3.6, 0.38, 15, 0, sofa) + caja(0.75, 7.38, 3.6, 0.78, 6, 0, asiento) +
    caja(0.55, 7.0, 0.24, 1.16, 10, 0, sofa) + caja(4.35, 7.0, 0.24, 1.16, 10, 0, sofa) +
    caja(1.1, 7.42, 0.6, 0.18, 6, 6, ["#a5b4fc", "#818cf8", "#c7d2fe"]) + caja(3.4, 7.42, 0.6, 0.18, 6, 6, ["#f9a8d4", "#f472b6", "#fbcfe8"]);
}
function mesita() {
  const [px, py] = iso(2.5, 8.85, 6);
  return caja(1.8, 8.55, 1.4, 0.62, 6, 0, ["#d6b88c", "#b8966a", "#ead4b0"]) + `<text x="${px}" y="${py - 1}" text-anchor="middle" font-size="9">📚☕</text>`;
}
function cafeteria() {
  const [px, py] = iso(17.8, 7.3, 15);
  return caja(15.4, 7.0, 3.4, 0.62, 15, 0, ["#92400e", "#78350f", "#e7e5e4"]) +
    caja(15.65, 7.06, 0.55, 0.42, 11, 15, ["#334155", "#1e293b", "#475569"]) +
    `<circle cx="${iso(15.92, 7.4, 22)[0]}" cy="${iso(15.92, 7.4, 22)[1]}" r="1.6" fill="#ef4444"/>` +
    `<text x="${px}" y="${py - 2}" text-anchor="middle" font-size="9">🥐 🍩 ☕</text>`;
}
const bidon = () => caja(14.15, 4.6, 0.42, 0.42, 16, 0, ["#e2e8f0", "#cbd5e1", "#f1f5f9"]) + caja(14.2, 4.65, 0.32, 0.32, 9, 16, ["#7dd3fc", "#38bdf8", "#bae6fd"]);

// set de grabación de «Contenido automatizado»: aro de luz, cámara y fondo
function setGrabacion(x, y) {
  let s = losa(x - 0.1, y - 0.3, 1.9, 1.7, 0.5, "#8b5cf6", 'opacity=".16"');
  s += caja(x + 1.25, y - 0.2, 0.5, 0.08, 30, 0, ["#c4b5fd", "#a78bfa", "#ddd6fe"]);
  s += caja(x + 0.25, y + 0.75, 0.06, 0.06, 20, 0, ["#334155", "#1e293b", "#475569"]) + caja(x + 0.12, y + 0.62, 0.32, 0.22, 7, 20, ["#111827", "#0f172a", "#374151"]);
  const [rx, ry] = iso(x + 0.95, y + 0.55, 26);
  s += caja(x + 0.93, y + 0.53, 0.05, 0.05, 22, 0, ["#334155", "#1e293b", "#475569"]) +
    `<circle cx="${rx}" cy="${ry}" r="7.5" fill="none" stroke="#fef9c3" stroke-width="2.6"/><circle cx="${rx}" cy="${ry}" r="7.5" fill="none" stroke="#fde047" stroke-width="1" opacity=".8"/>`;
  const [tx, ty] = iso(x + 0.25, y + 0.6, 30);
  return s + `<circle cx="${tx}" cy="${ty}" r="2" fill="#ef4444"/>`;
}
function mesaReunion() {
  const [px, py] = iso(11.8, 8.3, 9);
  let s = "";
  for (const [cx, cy] of [[10.6, 7.55], [10.6, 8.75], [12.9, 7.55], [12.9, 8.75]]) s += caja(cx, cy, 0.42, 0.42, 6, 0, ["#334155", "#1e293b", "#475569"]);
  s += caja(10.9, 7.6, 1.9, 1.35, 9, 0, ["#cbd5e1", "#94a3b8", "#f1f5f9"]);
  return s + `<text x="${px}" y="${py - 1}" text-anchor="middle" font-size="8">💡📊</text>`;
}
// letrero de pie al frente de cada sección
function letrero(sec) {
  const x = sec.x0 + ANCHO_SEC / 2, y = 5.45, [px, py] = iso(x, y, 0), txt = `${sec.emoji} ${sec.nombre}`, w = Math.round(txt.length * 5.4 + 16);
  return caja(x - 0.04, y - 0.04, 0.08, 0.08, 16, 0, ["#334155", "#1e293b", "#475569"]) +
    `<rect x="${px - w / 2}" y="${py - 30}" width="${w}" height="15" rx="7.5" fill="${sec.c}" stroke="#fff" stroke-width="1.5"/>` +
    `<text x="${px}" y="${py - 19.6}" text-anchor="middle" font-size="8.6" font-weight="800" fill="#fff">${txt}</text>`;
}
function separador(x) {
  const h = 16, p = [iso(x, 0.15), iso(x, 5.1), iso(x, 5.1, h), iso(x, 0.15, h)];
  return `<polygon points="${P(...p)}" fill="rgba(186,230,253,.28)" stroke="rgba(100,116,139,.6)" stroke-width="1"/>` +
    `<polyline points="${P(iso(x, 0.15, h), iso(x, 5.1, h))}" stroke="#475569" stroke-width="2" fill="none"/>` + planta(x, 5.25, 0, 0.8);
}

function paredes(noche) {
  let s = `<polygon points="${P(iso(0, 0), iso(0, 0, H), iso(W, 0, H), iso(W, 0))}" fill="${noche ? "#2b2760" : "#e9ecf6"}"/>`;
  s += `<polygon points="${P(iso(0, 0), iso(0, 0, H), iso(0, D, H), iso(0, D))}" fill="${noche ? "#221f52" : "#dde1f0"}"/>`;
  // zócalos y borde superior
  s += `<polygon points="${P(iso(0, 0), iso(0, 0, 5), iso(W, 0, 5), iso(W, 0))}" fill="#94a3b8"/><polygon points="${P(iso(0, 0), iso(0, 0, 5), iso(0, D, 5), iso(0, D))}" fill="#7c8aa3"/>`;
  s += `<polygon points="${P(iso(0, 0, H), iso(W, 0, H), iso(W, 0, H + 4), iso(0, 0, H + 4))}" fill="#475569"/><polygon points="${P(iso(0, 0, H), iso(0, D, H), iso(0, D, H + 4), iso(0, 0, H + 4))}" fill="#334155"/>`;
  const cielo = noche ? "#0b1026" : "url(#of-cielo)", edif = noche ? "#1e1b4b" : "#a5b4fc", luz = noche ? "#fde68a" : "#e0e7ff";
  const ventana = (x0, ancho, base = 20, alto = 54) => {
    let v = `<rect x="${x0}" y="${base}" width="${ancho}" height="${alto}" fill="${cielo}"/>`;
    for (let k = 0; k < ancho / 0.4; k++) {
      const bx = x0 + 0.05 + k * 0.4;
      const ed = Math.min(alto, 10 + ((k * 37 + Math.round(x0 * 10)) % 23) * alto / 54);
      v += `<rect x="${bx}" y="${base}" width=".32" height="${ed}" fill="${edif}"/>`;
      if (noche && k % 2) v += `<rect x="${bx + 0.1}" y="${base + ed - 6}" width=".08" height="2.5" fill="${luz}"/>`;
    }
    for (let k = 1; k < ancho / 1.3; k++) v += `<line x1="${x0 + k * 1.3}" y1="${base}" x2="${x0 + k * 1.3}" y2="${base + alto}" stroke="#fff" stroke-width="2" ${NS}/>`;
    return v + `<rect x="${x0}" y="${base}" width="${ancho}" height="${alto}" fill="none" stroke="#fff" stroke-width="3" ${NS}/>`;
  };
  let fondo = "";
  for (const sec of SECCIONES) fondo += ventana(sec.x0 + 0.55, 3.25, 18, 34) + `<rect x="${sec.x0 + 0.35}" y="58" width="3.65" height="17" rx=".15" fill="${sec.c}"/>`;
  fondo += ventana(15.0, 3.9, 18, 38) + `<rect x="15.0" y="60" width="3.9" height="15" rx=".15" fill="#1e1b4b"/>`;
  s += `<g transform="${M_FONDO}">${fondo}</g>`;
  const cartel = (x, z, txt, c, tam = 6.6) => { const [px, py] = iso(x, 0, z); return `<text transform="matrix(1 .5 0 1 ${px} ${py})" text-anchor="middle" font-size="${tam}" font-weight="800" fill="${c}" letter-spacing=".4">${txt}</text>`; };
  for (const sec of SECCIONES) s += cartel(sec.x0 + 2.17, 64, `${sec.emoji} ${sec.nombre.toUpperCase()}`, "#fff", sec.nombre.length > 12 ? 5.6 : 6.8);
  s += cartel(16.95, 65, "MI OFICINA IA ✦", "#fff");
  // pared izquierda: pizarra con el avance real y ventana de la sala
  const tareas = of.agentes.flatMap((a) => a.tareas);
  const n = (e) => tareas.filter((t) => t.estado === e).length;
  s += `<g transform="${M_IZQ}"><rect x="1.2" y="24" width="3.8" height="40" fill="#fff" stroke="#94a3b8" stroke-width="2" ${NS}/>${ventana(6.0, 3.4)}</g>`;
  const linea = (y, z, txt, c) => { const [px, py] = iso(0, y, z); return `<text transform="matrix(1 -.5 0 1 ${px} ${py})" font-size="6.6" font-weight="700" fill="${c}">${txt}</text>`; };
  s += linea(4.7, 56, "📋 Tablero", "#1e1b4b") + linea(2.6, 29, `✓ ${n("hecha")}`, "#64748b") + linea(4.7, 45, `Por hacer: ${n("pendiente")}`, "#2563eb") +
    linea(4.7, 37, `Trabajando: ${n("en_curso")}`, "#16a34a") + linea(4.7, 29, `Revisar: ${n("revision")}`, "#b45309");
  return s;
}

function svgOficina() {
  const hora = new Date().getHours(), noche = hora >= 19 || hora < 6;
  let s = `<svg class="of-svg" viewBox="0 -52 700 452" role="img" aria-label="Tu oficina con ${of.agentes.length} agentes">
    <defs><linearGradient id="of-cielo" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#e0f2fe"/><stop offset="1" stop-color="#7dd3fc"/></linearGradient>
      <linearGradient id="of-luz-cuerpo" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".12"/></linearGradient></defs>`;
  repartirPuestos();
  s += paredes(noche);
  // piso: baldosas, zona de madera, alfombra de la sala y piso del café
  s += losa(0, 0, W, D, 0, noche ? "#3b3664" : "#f3f4f8");
  s += `<g transform="${M_PISO}">`;
  for (let i = 1; i < W; i++) s += `<line x1="${i}" y1="0" x2="${i}" y2="${D}" stroke="${noche ? "#4c4680" : "#e3e5ee"}" ${NS}/>`;
  for (let j = 1; j < D; j++) s += `<line x1="0" y1="${j}" x2="${W}" y2="${j}" stroke="${noche ? "#4c4680" : "#e3e5ee"}" ${NS}/>`;
  const fin = SECCIONES[SECCIONES.length - 1].x0 + ANCHO_SEC;
  s += `<rect x="0.25" y="0.15" width="${fin - 0.25}" height="4.95" fill="${noche ? "#8a5a33" : "#c98f57"}"/>`;
  for (let k = 1; k < 12; k++) {
    const py = 0.15 + k * 0.41;
    s += `<line x1="0.25" y1="${py}" x2="${fin}" y2="${py}" stroke="${noche ? "#6f4626" : "#b27a45"}" ${NS}/>`;
    for (let q = (k % 3) * 0.9 + 0.6; q < fin - 0.1; q += 2.7) s += `<line x1="${q}" y1="${py - 0.41}" x2="${q}" y2="${py}" stroke="${noche ? "#6f4626" : "#b27a45"}" ${NS}/>`;
  }
  for (const sec of SECCIONES) s += `<rect x="${sec.x0 + 0.08}" y="0.23" width="${ANCHO_SEC - 0.16}" height="4.79" rx=".12" fill="${sec.c}" fill-opacity=".1" stroke="${sec.c}" stroke-opacity=".75" stroke-width="2.5" ${NS}/>`;
  s += `<rect x="10.2" y="7.1" width="3.4" height="2.4" rx=".3" fill="${noche ? "#334155" : "#e0e7ff"}" opacity=".85"/>`;
  s += `<rect x="0.45" y="6.75" width="4.5" height="2.95" rx=".35" fill="${noche ? "#4338ca" : "#c7d2fe"}"/><rect x="0.65" y="6.95" width="4.1" height="2.55" rx=".25" fill="none" stroke="#a5b4fc" stroke-width="1.5" ${NS}/>`;
  s += `<rect x="15.0" y="6.55" width="4.05" height="3.5" fill="${noche ? "#57534e" : "#e7e5e4"}"/>`;
  s += `<rect x="5.6" y="6.6" width="3.2" height="1.8" rx=".2" fill="${noche ? "#1e3a8a" : "#dbeafe"}" opacity=".8"/>`;
  s += `</g>`;
  s += `<polygon points="${P(iso(0, D), iso(W, D), iso(W, D, -10), iso(0, D, -10))}" fill="#6d5bd0"/><polygon points="${P(iso(W, 0), iso(W, D), iso(W, D, -10), iso(W, 0, -10))}" fill="#5443b8"/>`;

  // agentes: cada uno a su zona según el estado
  // el ping-pong solo se usa si hay al menos dos agentes libres para jugar
  const nLibres = of.agentes.filter((a) => a.estado === "libre").length;
  const libres = { revision: LUGARES.revision.slice(), libre: LUGARES.libre.filter((l) => nLibres >= 2 || l[3] !== "ping"), pausa: LUGARES.pausa.slice() };
  const obj = [], tags = [];
  let jugadores = 0;
  of.agentes.forEach((a, i) => {
    const pool = libres[a.estado];
    const lugar = pool && pool.length ? pool.shift() : null;
    obj.push([PUESTOS[i][0] + PUESTOS[i][1] + 1, escritorio(a, i, !lugar)]);
    if (!lugar) { const [px, py] = iso(PUESTOS[i][0] + 0.75, PUESTOS[i][1] - 0.05); tags.push(etiqueta(a, px, py - 56, "")); return; }
    const [x, y, z, mov] = lugar;
    if (mov === "ping") jugadores++;
    const modo = mov === "sofa" ? "sofa" : mov === "taza" ? "taza" : "parado";
    const anim = mov === "pasea" ? `class="of-pasea" style="--dx:${i % 2 ? 14 : -14}px;--dy:${i % 2 ? 7 : 7}px;--t:${3.4 + (i % 3) * 0.7}s;--del:-${i * 0.6}s"`
      : mov === "ping" ? `class="of-pasea" style="--dx:-5px;--dy:2.5px;--t:.65s;--del:-${i * 0.3}s"` : "";
    const [px, py] = iso(x, y, z);
    const aro = sel === a.id ? `<ellipse cx="0" cy="2" rx="16" ry="6.5" fill="none" stroke="${a.color}" stroke-width="2.5"/>` : "";
    obj.push([x + y + 0.5, `<g class="of-puesto${sel === a.id ? " sel" : ""}" data-ag="${a.id}" role="button" tabindex="0" aria-label="${esc(a.nombre)}, ${esc(a.rol)}">
      <g transform="translate(${px} ${py})"><g ${anim}><g class="of-persona${a.estado === "pausa" ? " zz" : ""}">${aro}${persona(a, modo)}</g></g></g></g>`]);
    tags.push(etiqueta(a, px, py - (modo === "sofa" ? 54 : 62), anim));
  });

  // muebles ordenados por profundidad
  obj.push([16.0, jardin()], [19.7, arbol()], [16.2 + 4.0, banca(15.6, 4.05, 1.3, 0.38, 7)], [18.6 + 2.0, banca(18.55, 1.5, 0.38, 1.2, 7)]);
  for (const [bx, by] of [[15.35, 1.35], [18.65, 1.15], [18.75, 4.35], [15.3, 3.6]]) obj.push([bx + by, arbusto(bx, by, 7)]);
  obj.push([8.5, sala()], [11.2, mesita()], [14.8, pingpong(jugadores >= 2)], [23.1, cafeteria()], [19.0, bidon()], [19.4, mesaReunion()]);
  const sc = SECCIONES.find((q) => q.id === "cont");
  obj.push([sc.x0 + 0.55 + 3.4 + 1, setGrabacion(sc.x0 + 0.55, 3.4)]);
  for (const sec of SECCIONES) obj.push([sec.x0 + ANCHO_SEC / 2 + 5.45, letrero(sec)]);
  for (const sec of SECCIONES.slice(1)) obj.push([sec.x0 - 0.15 + 2.45, separador(sec.x0 - 0.15)]);
  obj.push([10.9, planta(0.4, 10.4, 0, 1.15)], [14.6, planta(14.2, 0.4)], [20.0, planta(19.6, 0.4, 0, 1.1)], [25.2, planta(19.6, 5.6)], [30.2, planta(19.6, 10.6)], [16.3, planta(5.7, 10.6)], [24.4, planta(13.8, 10.6)]);
  obj.sort((p, q) => p[0] - q[0]).forEach(([, o]) => { s += o; });

  // baranda de vidrio al frente y a la derecha
  const vidrio = (pts) => `<polygon points="${P(...pts)}" fill="rgba(186,230,253,.2)" stroke="rgba(148,163,184,.55)" stroke-width="1"/>`;
  s += vidrio([iso(0, D), iso(W, D), iso(W, D, 20), iso(0, D, 20)]) + vidrio([iso(W, 0), iso(W, D), iso(W, D, 20), iso(W, 0, 20)]);
  s += `<polyline points="${P(iso(0, D, 20), iso(W, D, 20), iso(W, 0, 20))}" fill="none" stroke="#334155" stroke-width="2.5" stroke-linecap="round"/>`;
  for (let k = 0; k <= W; k += 2) s += `<line x1="${iso(k, D)[0]}" y1="${iso(k, D)[1]}" x2="${iso(k, D, 20)[0]}" y2="${iso(k, D, 20)[1]}" stroke="#334155" stroke-width="1.6"/>`;
  for (let k = 0; k < D; k += 2) s += `<line x1="${iso(W, k)[0]}" y1="${iso(W, k)[1]}" x2="${iso(W, k, 20)[0]}" y2="${iso(W, k, 20)[1]}" stroke="#334155" stroke-width="1.6"/>`;
  if (noche) s += `<rect x="0" y="-52" width="700" height="452" fill="#0b1026" opacity=".18" pointer-events="none"/>`;
  return s + tags.join("") + "</svg>";
}

// ---------------------------------------------------------------- vistas
function pintar() {
  if (!of) return;
  const r = of.resumen;
  $("#of-sub").textContent = `${of.agentes.length} agentes · ${r.trabajando} trabajando · ${r.para_revisar} para revisar`;
  $$("#of-n-rev, #of-n-rev-cel").forEach((el) => { el.textContent = r.para_revisar || ""; });
  $$("#of-tabs [data-t], #of-nav [data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  const v = { oficina: vistaOficina, revisar: vistaRevisar, tablero: vistaTablero, ayuda: vistaAyuda }[tab] || vistaOficina;
  const sc = $(".of-scroll"), izq = sc ? sc.scrollLeft : null;
  $("#of-cuerpo").innerHTML = v();
  const nuevo = $(".of-scroll");
  if (nuevo && nuevo.scrollWidth > nuevo.clientWidth) nuevo.scrollLeft = izq !== null ? izq : (nuevo.scrollWidth - nuevo.clientWidth) / 2;
}

function vistaOficina() {
  const a = agente(sel);
  const boton = (x) => `<button class="of-mini${x.id === sel ? " on" : ""}" data-ag="${x.id}" title="${esc(x.nombre)} · ${esc(x.rol)}">
      <span class="of-cara" style="--c:${x.color}">${x.emoji}<i style="background:${(ESTADO[x.estado] || ESTADO.libre).c}"></i></span><small>${esc(x.nombre)}</small></button>`;
  const fila = SECCIONES.map((sec) => {
    const ags = of.agentes.filter((x) => seccionDe(x) === sec).sort((p, q) => (sec.orden.indexOf(p.id) + 99) % 99 - (sec.orden.indexOf(q.id) + 99) % 99);
    return ags.length ? `<div class="of-grupo" style="--c:${sec.c}"><b>${sec.emoji} ${sec.nombre}</b><div class="of-grupo-ag">${ags.map(boton).join("")}</div></div>` : "";
  }).join("");
  const cuenta = (e) => of.agentes.filter((x) => x.estado === e).length;
  const leyenda = [["⌨️", "Escritorio", ["trabajando o con encargos", "trabajando o con encargos"], cuenta("trabajando") + cuenta("encargos") + cuenta("alerta")],
    ["☕", "Café", ["espera tu revisión", "esperan tu revisión"], cuenta("revision")], ["🌳", "Jardín y ping-pong", ["libre", "libres"], cuenta("libre")], ["🛋️", "Sofá", ["en pausa", "en pausa"], cuenta("pausa")]]
    .map(([e, z, [t1, t2], n]) => [e, z, n === 1 ? t1 : t2, n]).map(([e, z, t, n]) => `<span class="of-zona${n ? "" : " vacia"}"><b>${e} ${z}</b><small>${n} ${t}</small></span>`).join("");
  const an = of.anime && of.anime.actual;
  const pedido = an && an.estado === "esperando_ok" ? `<button class="of-pedido" data-ag="vera">📣 <b class="of-pedido-m">Pedido para Paulo: revisa los videos de mañana</b> <span>Ver en Vera →</span></button>` : "";
  return `${pedido}<div class="card of-mapa"><div class="of-scroll">${svgOficina()}</div>
      <div class="of-pie"><div class="of-leyenda">${leyenda}</div>
      <a class="btn of-todos" href="${urlClaude(PROMPT_TODOS)}" target="_blank" rel="noopener">▶ Poner a trabajar a toda la oficina</a></div></div>
    <div class="of-fila">${fila}</div>
    ${panelAgente(a)}`;
}

function panelAgente(a) {
  const st = ESTADO[a.estado] || ESTADO.libre;
  const abiertas = a.tareas.filter((t) => t.estado !== "hecha").length;
  const rev = a.entregas.filter((e) => e.estado === "revision").length;
  const tabs = [["resumen", "Resumen"], ["tareas", `Tareas${abiertas ? ` · ${abiertas}` : ""}`], ["entregas", `Entregas${rev ? ` · ${rev}` : ""}`], ["chat", `Chat${a.sin_leer ? ` · ${a.sin_leer}` : ""}`]];
  if (CON_VOZ.includes(a.id)) tabs.push(["voz", "🎙️ Voz"]);
  else if (subtab === "voz") subtab = "resumen";
  let cuerpo = "";
  if (subtab === "tareas") cuerpo = listaTareas(a.tareas, false) + formTarea(a);
  else if (subtab === "entregas") cuerpo = a.entregas.length ? a.entregas.map((e) => tarjetaEntrega(e, false)).join("") : `<p class="vacio">Aún no entrega nada. Pulsa «Poner a trabajar en Claude».</p>`;
  else if (subtab === "chat") cuerpo = vistaChat(a);
  else if (subtab === "voz") cuerpo = vistaVoz(a);
  else cuerpo = resumenAgente(a);
  return `<section class="card of-panel" style="--c:${a.color}">
    <div class="of-panel-top">
      <span class="of-avatar">${a.emoji}</span>
      <div class="of-panel-txt"><strong>${esc(a.nombre)} <small>· ${esc(seccionDe(a).emoji)} ${esc(seccionDe(a).nombre)}</small></strong><span>${esc(a.rol)}</span>
        <em class="of-estado" style="--e:${st.c}">${st.b} ${esc(a.frase)}</em></div>
      <div class="of-panel-acc">
        <a class="btn chico" href="${urlClaude(promptAgente(a))}" target="_blank" rel="noopener">▶ Poner a trabajar en Claude</a>
        <button class="btn chico sec" data-acc="pausa" data-id="${a.id}">${a.pausa ? "Reactivar" : "Pausar"}</button>
      </div>
    </div>
    <nav class="of-sub">${tabs.map(([k, t]) => `<button class="${subtab === k ? "on" : ""}" data-sub="${k}">${t}</button>`).join("")}</nav>
    <div class="of-panel-cuerpo">${cuerpo}</div>
  </section>`;
}

// ---------------------------------------------------------------- ANIME ZONE (estado diario de Vera)
const REDES = { youtube: "▶️ YouTube", tiktok: "🎵 TikTok", instagram: "📸 Instagram" };
const hora12 = (h) => { const m = /^(\d{1,2}):(\d{2})$/.exec(h || ""); if (!m) return h || "sin hora"; const n = +m[1]; return `${(n % 12) || 12}:${m[2]} ${n < 12 ? "AM" : "PM"}`; };
const diaBonito = (f) => { try { return new Date(f + "T12:00:00").toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" }); } catch (e) { return f; } };
const durTxt = (s) => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min` : "";
function tarjetaVideo(v, i) {
  const redes = (v.redes || []).map((r) => `<span class="of-red">${esc(REDES[String(r).toLowerCase()] || r)}</span>`).join("");
  return `<article class="of-video"><header><b>${i + 1}. ${esc(v.titulo)}</b><span class="of-hora">🕕 ${esc(hora12(v.hora))}</span></header>
    <div class="of-video-meta">${redes}${v.duracion ? `<span class="of-red${v.duracion < 60 ? " mal" : ""}">⏱ ${durTxt(v.duracion)}</span>` : ""}</div>
    ${v.texto ? `<p class="of-video-txt">${esc(v.texto)}</p>` : ""}</article>`;
}
function panelAnime() {
  const an = of.anime || {}, x = an.actual, nom = an.estados || {};
  if (!x) return `<div class="of-anime"><p class="of-mini-t">🎬 Hoy en ANIME ZONE</p><p class="vacio">Aún no hay estado. Lo manda Claude desde tu canal «vera-youtube» de Duet.</p></div>`;
  const pasos = ["haciendo", "esperando_ok", "programado", "publicado"], idx = pasos.indexOf(x.estado);
  const linea = pasos.map((p, i) => `<span class="of-paso${i < idx ? " ok" : i === idx ? " on" : ""}">${esc(nom[p] || p)}</span>`).join("");
  const pub = (an.publicados || []).map((p) => `<li><b>${esc(diaBonito(p.fecha))}</b><span>${p.videos.map((v) => `${esc(hora12(v.hora))} · ${esc(v.titulo)}`).join("<br>") || "—"}</span></li>`).join("");
  return `<div class="of-anime e-${esc(x.estado)}">
    <div class="of-anime-top"><p class="of-mini-t" style="margin:0">🎬 Hoy en ANIME ZONE · ${esc(diaBonito(x.fecha))}</p><small>actualizado ${esc(fecha(x.cuando))}</small></div>
    ${x.estado === "error" ? `<p class="of-alerta">⚠️ ${esc(nom.error || "Hubo un problema")}${x.nota ? ": " + esc(x.nota) : ""}</p>` : `<div class="of-pasos-anime">${linea}</div>`}
    ${x.estado === "esperando_ok" ? `<p class="of-pedido-txt">📣 Pedido para Paulo: revisa los videos de mañana y da tu ok en el canal «vera-youtube».</p>` : ""}
    ${x.nota && x.estado !== "error" ? `<p class="of-consejo">📝 ${esc(x.nota)}</p>` : ""}
    ${(x.videos || []).length ? x.videos.map(tarjetaVideo).join("") : `<p class="vacio">Sin videos en este estado.</p>`}
    <details class="of-historial"><summary>📅 Historial de lo publicado (${(an.publicados || []).length} días)</summary>
      ${pub ? `<ul class="of-items">${pub}</ul>` : `<p class="vacio">Todavía no hay días publicados.</p>`}</details>
  </div>`;
}

function resumenAgente(a) {
  let rep = a.id === "vera" ? panelAnime() : "";
  if (a.reporte) {
    const r = a.reporte;
    const cifras = (r.cifras || []).map((c) => `<div class="of-cifra${c.mal ? " mal" : ""}"><b>${esc(c.n)}</b><small>${esc(c.t)}</small></div>`).join("");
    let extra = "";
    if (a.auto === "pendientes" && r.items && r.items.length) {
      extra = `${r.consejo ? `<p class="of-consejo">💡 ${esc(r.consejo)}</p>` : ""}<ul class="of-items">${r.items.map((i) => `<li class="${i.urgente ? "urg" : ""}"><span>${esc(i.titulo)}</span><b>${esc(i.cuando)}</b></li>`).join("")}</ul>` +
        (r.eventos && r.eventos.length ? `<p class="of-mini-t">Próximos eventos</p><ul class="of-items">${r.eventos.map((e) => `<li><span>${esc(e.titulo)}</span><b>${esc(e.dia)} ${esc(e.hora)}</b></li>`).join("")}</ul>` : "");
    }
    if (a.auto === "finanzas") {
      extra = (r.alertas || []).map((t) => `<p class="of-alerta">⚠️ ${esc(t)}</p>`).join("") +
        (r.top && r.top.length ? `<p class="of-mini-t">En qué se va tu plata este mes</p>${r.top.map((t) => `<div class="of-barra"><span>${esc(t.c)}</span><i style="--p:${t.pct}%"></i><b>S/ ${t.v.toLocaleString("es-PE")}</b></div>`).join("")}` : "") +
        (r.presupuestos && r.presupuestos.length ? `<p class="of-mini-t">Tus presupuestos</p>${r.presupuestos.map((t) => `<div class="of-barra"><span>${esc(t.c)}</span><i style="--p:${Math.min(100, Math.round(100 * t.g / t.p))}%"></i><b>S/ ${t.g.toLocaleString("es-PE")} / ${t.p.toLocaleString("es-PE")}</b></div>`).join("")}` : "") +
        (r.ahorro && r.ahorro.saldo != null && r.ahorro.meta ? `<p class="of-mini-t">Meta de ahorro ${new Date().getFullYear()}</p><div class="of-barra"><span>Ahorro</span><i style="--p:${Math.min(100, Math.round(100 * r.ahorro.saldo / r.ahorro.meta))}%"></i><b>S/ ${r.ahorro.saldo.toLocaleString("es-PE")} / ${r.ahorro.meta.toLocaleString("es-PE")}</b></div>` : "") +
        (r.origen ? `<p class="of-mini-t" style="opacity:.75">Fuente: ${esc(r.origen)}</p>` : "");
    }
    if (a.auto === "colegio") {
      extra = (r.alertas || []).map((t) => `<p class="of-alerta">⚠️ ${esc(t)}</p>`).join("") +
        (r.movimientos && r.movimientos.length ? `<p class="of-mini-t">Movimientos del ${esc(r.dia)}</p><ul class="of-items">${r.movimientos.map((m) =>
          `<li><span>${m.t === "ingreso" ? "🟢" : "🔴"} ${esc(m.c)}</span><b style="color:${m.t === "ingreso" ? "#15803d" : "#b91c1c"}">${m.t === "ingreso" ? "+" : "−"}S/ ${m.v.toLocaleString("es-PE", { minimumFractionDigits: 2 })}</b></li>`).join("")}</ul>` : "") +
        (r.semana ? `<p class="of-mini-t">Últimos 7 días</p><div class="of-barra"><span>Cobrado</span><i style="--p:${Math.min(100, Math.round(100 * r.semana.ingresos / Math.max(r.semana.ingresos, r.semana.gastos, 1)))}%"></i><b>S/ ${r.semana.ingresos.toLocaleString("es-PE")}</b></div>` +
          `<div class="of-barra"><span>Gastado</span><i style="--p:${Math.min(100, Math.round(100 * r.semana.gastos / Math.max(r.semana.ingresos, r.semana.gastos, 1)))}%"></i><b>S/ ${r.semana.gastos.toLocaleString("es-PE")}</b></div>` : "") +
        (r.top && r.top.length ? `<p class="of-mini-t">En qué se fue el dinero este mes</p>${r.top.map((t) => `<div class="of-barra"><span>${esc(t.c)}</span><i style="--p:${t.pct}%"></i><b>S/ ${t.v.toLocaleString("es-PE")}</b></div>`).join("")}` : "") +
        (r.origen ? `<p class="of-mini-t" style="opacity:.75">Fuente: ${esc(r.origen)}</p>` : "");
    }
    rep = `<div class="of-reporte"><p class="of-mini-t">📊 Reporte automático (se actualiza solo)</p>${cifras ? `<div class="of-cifras">${cifras}</div>` : ""}
      ${!r.ok ? `<p class="of-alerta">${esc(r.texto)}</p>` : ""}${extra}</div>`;
  }
  return `${rep}
    <p class="of-mision">${esc(a.mision)}</p>
    <div class="of-dos"><div><p class="of-mini-t">Qué hace</p><ul class="of-lista">${a.hace.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>
      <div><p class="of-mini-t">Herramientas</p><ul class="of-lista">${a.herramientas.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div></div>
    ${a.ultimo ? `<p class="of-ultimo">Último trabajo: <b>${esc(a.ultimo.titulo)}</b> · ${esc(fecha(a.ultimo.fecha))}</p>` : ""}`;
}

function listaTareas(tareas, conAgente) {
  if (!tareas.length) return `<p class="vacio">Sin tareas.</p>`;
  const sig = { pendiente: "en_curso", en_curso: "revision", revision: "hecha", hecha: "pendiente" };
  return `<ul class="of-tareas">${tareas.map((t) => {
    const a = agente(t.agente);
    return `<li class="of-tarea e-${t.estado}">
      <button class="of-check" data-acc="estado" data-id="${t.id}" data-e="${t.estado === "hecha" ? "pendiente" : "hecha"}" title="${t.estado === "hecha" ? "Reabrir" : "Marcar hecha"}" aria-label="Marcar">${t.estado === "hecha" ? "✓" : ""}</button>
      <div class="of-tarea-txt"><strong>${conAgente ? `${a.emoji} ` : ""}${esc(t.titulo)}</strong>${t.detalle ? `<small>${esc(t.detalle.slice(0, 220))}${t.detalle.length > 220 ? "…" : ""}</small>` : ""}
        <span class="of-chip-e">${esc(of.estados[t.estado])}${conAgente ? ` · ${esc(a.nombre)}` : ""}</span></div>
      <div class="of-tarea-acc">${t.estado !== "hecha" ? `<button class="btn chico sec" data-acc="estado" data-id="${t.id}" data-e="${sig[t.estado]}">→ ${esc(of.estados[sig[t.estado]])}</button>` : ""}
        <button class="icon-btn of-x" data-acc="borrar-t" data-id="${t.id}" title="Borrar" aria-label="Borrar tarea">${ico("x")}</button></div></li>`;
  }).join("")}</ul>`;
}

function formTarea(a) {
  return `<form class="of-form" data-form="tarea" data-ag="${a.id}">
    <input name="titulo" maxlength="140" required placeholder="Nuevo encargo para ${esc(a.nombre)}…" aria-label="Encargo">
    <textarea name="detalle" rows="2" maxlength="4000" placeholder="Detalles (opcional): contexto, formato, plazo…" aria-label="Detalles"></textarea>
    <button class="btn" type="submit">${ico("mas")}Encargar</button></form>`;
}

function tarjetaEntrega(e, conAgente) {
  const a = agente(e.agente), abierto = abierta === e.id;
  const etiqueta = { revision: "Para revisar", aprobada: "Aprobada ✓", cambios: "Pediste cambios" }[e.estado];
  return `<article class="of-entrega e-${e.estado}">
    <header data-acc="abrir" data-id="${e.id}"><span class="of-avatar chico" style="--c:${a.color}">${a.emoji}</span>
      <div><strong>${esc(e.titulo)}</strong><small>${conAgente ? esc(a.nombre) + " · " : ""}${esc(fecha(e.creada))}</small></div>
      <em class="of-chip-e">${etiqueta}</em><span class="of-flecha">${abierto ? "▴" : "▾"}</span></header>
    ${abierto ? `<div class="of-md">${md(e.contenido)}</div>
      ${e.comentario ? `<p class="of-coment">Tu comentario: ${esc(e.comentario)}</p>` : ""}
      <div class="of-entrega-acc">
        ${e.estado === "revision" ? `<button class="btn" data-acc="aprobar" data-id="${e.id}">✓ Aprobar</button>
          <input class="of-cambio" data-para="${e.id}" maxlength="2000" placeholder="¿Qué cambiarías? (opcional)" aria-label="Cambios">
          <button class="btn sec" data-acc="cambios" data-id="${e.id}">Pedir cambios</button>` : ""}
        <button class="btn chico sec" data-acc="copiar" data-id="${e.id}">📋 Copiar</button>
        ${CON_VOZ.includes(e.agente) ? `<button class="btn chico sec" data-acc="voz-e" data-id="${e.id}">🎙️ Pasar a voz</button>` : ""}
        <button class="btn chico sec of-borrar" data-acc="borrar-e" data-id="${e.id}">Borrar</button>
      </div>` : ""}
  </article>`;
}

// ---------------------------------------------------------------- voz con ElevenLabs
async function cargarVoz() {
  if (vozCargando) return;
  vozCargando = true;
  try { voz = await api("/api/oficina/voz"); } catch (e) { voz = { conectado: false, audios: [], error: e.message }; }
  vozCargando = false;
  if (subtab === "voz") pintar();
}
async function accionVoz(ruta, cuerpo, msg) {
  try { const r = await api(ruta, cuerpo); voz = r.voz; pintar(); if (msg) toast(msg); return r.res || {}; }
  catch (e) { toast(e.message); return null; }
}
const limpiarMd = (t) => String(t || "").split("\n").filter((l) => !/^\s*\|?\s*:?-{2,}/.test(l) && !/^\s*[-*_]{3,}\s*$/.test(l))
  .map((l) => l.replace(/^#{1,6}\s*/, "").replace(/^\s*[-*+]\s+/, "").replace(/\*\*|__|`/g, "").replace(/^\|(.*)\|$/, (m, c) => c.split("|").map((x) => x.trim()).filter(Boolean).join(" · ")))
  .join("\n").replace(/\n{3,}/g, "\n\n").trim();

let vozCambiar = {};           // mostrar el formulario para cambiar la clave
function formClave(a, otra, st) {
  const otraSt = voz.agentes[otra] || {};
  return `<form class="of-form" data-form="voz-clave" data-ag="${a.id}">
      <div class="of-form fila" style="margin:0"><input name="clave" type="password" autocomplete="off" required placeholder="Pega aquí la clave de ElevenLabs de ${esc(a.nombre)} (empieza con sk_)" aria-label="Clave de ElevenLabs">
        <button class="btn" type="submit">Conectar</button></div>
      <label class="of-check-l"><input type="checkbox" name="ambas" value="1"${otraSt.conectado ? "" : " checked"}> Usar esta misma cuenta también para ${esc(agente(otra).nombre)}</label>
      ${st.conectado ? `<button class="btn chico sec" type="button" data-acc="voz-no-cambiar" data-id="${a.id}">Cancelar</button>` : ""}
    </form>`;
}
function vistaVoz(a) {
  if (!voz) { cargarVoz(); return `<p class="vacio">Cargando voces…</p>`; }
  const st = (voz.agentes || {})[a.id] || { conectado: false }, otra = CON_VOZ.find((x) => x !== a.id), nOtra = agente(otra).nombre;
  const motor = voz.estudio ? (st.motor || "estudio") : "elevenlabs";
  const selMotor = voz.estudio ? `<div class="of-motor" role="group" aria-label="Motor de voz">
      <button class="${motor === "estudio" ? "on" : ""}" data-acc="voz-motor" data-id="${a.id}" data-m="estudio">🎚️ Mi Estudio de Voz <small>propio · gratis</small></button>
      <button class="${motor === "elevenlabs" ? "on" : ""}" data-acc="voz-motor" data-id="${a.id}" data-m="elevenlabs">ElevenLabs <small>usa créditos</small></button></div>` : "";
  if (motor === "estudio") return selMotor + vistaVozEstudio(a, st);
  const pasos = `<ol class="of-pasos">
        <li>Entra a <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noopener">elevenlabs.io → Settings → API Keys</a> con la cuenta que quieres para ${esc(a.nombre)}.</li>
        <li>Toca <b>«Create API Key»</b>, ponle de nombre <b>Mi Oficina</b> y dale acceso a <b>Text to Speech</b> y <b>Voices</b>.</li>
        <li>Copia la clave <b>en ese momento</b> (empieza con <b>sk_</b>; no es el «ID») y pégala aquí abajo.</li>
      </ol>`;
  if (!st.conectado) return selMotor + `<div class="of-voz">
      <p class="of-mision">Conecta <b>ElevenLabs</b> para que ${esc(a.nombre)} convierta sus guiones en voz. Puedes usar <b>una cuenta para cada una</b> (por ejemplo la cuenta de cada marca) o la misma para las dos.</p>
      ${pasos}${formClave(a, otra, st)}
      <p class="of-nota">🔒 La clave se guarda solo en tu servidor y nunca se vuelve a mostrar. No la mandes por ningún chat.</p>
      ${st.error ? `<p class="of-alerta">${esc(st.error)}</p>` : ""}</div>`;
  const u = st.uso, mia = st.voz;
  const uso = u && u.limite ? `<div class="of-barra"><span>Créditos del mes</span><i style="--p:${Math.min(100, Math.round(100 * u.usados / u.limite))}%"></i><b>${u.usados.toLocaleString("es-PE")} / ${u.limite.toLocaleString("es-PE")}</b></div>` : "";
  const opciones = (st.voces || []).map((v) => `<option value="${esc(v.id)}"${mia && mia.id === v.id ? " selected" : ""}>${esc(v.nombre)}${v.desc ? " · " + esc(v.desc) : ""}</option>`).join("");
  const modelos = (voz.modelos || []).map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join("");
  const txt = vozTexto[a.id] || "";
  const audios = (voz.audios || []).filter((x) => x.agente === a.id);
  return selMotor + `<div class="of-voz">
    ${st.error ? `<p class="of-alerta">${esc(st.error)}</p>` : ""}
    <p class="of-mini-t">ElevenLabs de ${esc(a.nombre)} conectado ✓ · clave …${esc(st.clave_fin)}${u && u.plan ? ` · plan ${esc(u.plan)}` : ""}${st.misma ? ` · misma cuenta que ${esc(nOtra)}` : ` · cuenta propia`}</p>${uso}
    ${vozCambiar[a.id] ? pasos + formClave(a, otra, st) : ""}
    <div class="of-form of-form-g"><label class="of-mini-t" style="margin:0">Voz de ${esc(a.nombre)}</label>
      <select data-voz-sel="${a.id}" aria-label="Voz">${opciones}</select>
      ${mia && mia.muestra ? `<audio class="of-muestra" controls preload="none" src="${esc(mia.muestra)}"></audio>` : "<span></span>"}</div>
    <form class="of-form" data-form="voz-gen" data-ag="${a.id}">
      <input name="titulo" maxlength="120" placeholder="Nombre del audio (ej. Guion video 1)" aria-label="Nombre del audio">
      <textarea name="texto" rows="7" maxlength="5000" required placeholder="Pega aquí lo que ${esc(a.nombre)} debe narrar. Tip: solo la narración, sin indicaciones de cámara." aria-label="Texto">${esc(txt)}</textarea>
      <div class="of-voz-pie"><small class="of-cuenta">${txt.length} / 5000 letras · cada letra gasta 1 crédito</small>
        <select name="modelo" aria-label="Calidad">${modelos}</select>
        <button class="btn" type="submit">🎙️ Generar audio</button></div>
    </form>
    <p class="of-mini-t">Audios de ${esc(a.nombre)}</p>
    ${audios.length ? `<ul class="of-audios">${audios.map((x) => `<li><div><b>${esc(x.titulo)}</b><small>${esc(fecha(x.creado))} · voz ${esc(x.voz)} · ${x.letras} letras</small></div>
        <audio controls preload="none" src="/oficina/audio/${x.id}.mp3"></audio>
        <div class="of-audio-acc"><a class="btn chico sec" href="/oficina/audio/${x.id}.mp3?descargar=1">⬇ Descargar</a>
        <button class="btn chico sec of-borrar" data-acc="voz-borrar" data-id="${x.id}">Borrar</button></div></li>`).join("")}</ul>`
      : `<p class="vacio">Aún no hay audios. Escribe un texto arriba o abre una entrega y toca «🎙️ Pasar a voz».</p>`}
    <p class="of-nota">Plan gratis de ElevenLabs: unos 10 000 créditos al mes por cuenta y <b>sin permiso para uso comercial</b>; para monetizar videos con estas voces necesitas un plan de pago.
      ${voz.desde_variable ? "" : `<button class="btn chico sec" data-acc="voz-cambiar" data-id="${a.id}">Cambiar cuenta de ${esc(a.nombre)}</button>
      <button class="btn chico sec" data-acc="voz-salir" data-id="${a.id}">Desconectar a ${esc(a.nombre)}</button>`}</p>
  </div>`;
}

function vistaVozEstudio(a, st) {
  const es = voz.estudio, mia = st.voz_estudio || {};
  const grupos = [["casa", "Voces de la casa (español)"], ["mia", "Mis voces"], ["base", "Voces base"]];
  const opciones = grupos.map(([t, n]) => {
    const vs = (es.voces || []).filter((v) => v.tipo === t);
    return vs.length ? `<optgroup label="${n}">${vs.map((v) => `<option value="${esc(v.id)}"${mia.id === v.id ? " selected" : ""}>${esc(v.nombre)} · ${esc(v.desc)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  const txt = vozTexto[a.id] || "";
  const audios = (voz.audios || []).filter((x) => x.agente === a.id);
  const prep = es.modelo !== "listo" ? `<p class="of-alerta">${es.modelo === "error" ? esc(es.error) : `Preparando el motor por primera vez (${es.progreso || 0}%). Tarda 1 o 2 minutos; puedes escribir mientras.`}</p>` : "";
  return `<div class="of-voz">
    <p class="of-mini-t">${esc(a.nombre)} narra con tu motor propio ✓ · sin créditos · con subtítulos · <a href="/voz" target="_blank" rel="noopener">abrir Mi Estudio de Voz ↗</a></p>${prep}
    <div class="of-form of-form-g"><label class="of-mini-t" style="margin:0">Voz de ${esc(a.nombre)}</label>
      <select data-voz-sel="${a.id}" aria-label="Voz">${opciones}</select>
      ${mia.id ? `<audio class="of-muestra" controls preload="none" src="/voz/muestra/${esc(mia.id)}.mp3"></audio>` : "<span></span>"}</div>
    <form class="of-form" data-form="voz-gen" data-ag="${a.id}">
      <input name="titulo" maxlength="120" placeholder="Nombre del audio (ej. Guion video 1)" aria-label="Nombre del audio">
      <textarea name="texto" rows="7" maxlength="5000" required placeholder="Pega aquí lo que ${esc(a.nombre)} debe narrar. Escribe [pausa] para un silencio." aria-label="Texto">${esc(txt)}</textarea>
      <div class="of-voz-pie"><small class="of-cuenta">${txt.length} / 5000 letras · gratis</small>
        <button class="btn" type="submit">🎙️ Generar audio</button></div>
    </form>
    <p class="of-mini-t">Audios de ${esc(a.nombre)}</p>
    ${audios.length ? `<ul class="of-audios">${audios.map((x) => `<li><div><b>${esc(x.titulo)}</b><small>${esc(fecha(x.creado))} · voz ${esc(x.voz)}${x.segundos ? ` · ${x.segundos} s` : ` · ${x.letras} letras`}${x.modelo === "estudio" ? " · Mi Estudio" : " · ElevenLabs"}</small></div>
        <audio controls preload="none" src="/oficina/audio/${x.id}.mp3"></audio>
        <div class="of-audio-acc"><a class="btn chico sec" href="/oficina/audio/${x.id}.mp3?descargar=1">⬇ MP3</a>
        ${x.srt ? `<a class="btn chico sec" href="/voz/audio/${x.id}.srt">⬇ Subtítulos</a>` : ""}
        <button class="btn chico sec of-borrar" data-acc="voz-borrar" data-id="${x.id}">Borrar</button></div></li>`).join("")}</ul>`
      : `<p class="vacio">Aún no hay audios. Escribe un texto arriba o abre una entrega y toca «🎙️ Pasar a voz».</p>`}
  </div>`;
}

function vistaChat(a) {
  const ms = a.mensajes.map((m) => `<div class="of-msg ${m.de === "tu" ? "yo" : "ag"}"><p>${m.de === "tu" ? esc(m.texto) : md(m.texto)}</p><small>${m.de === "tu" ? "Tú" : esc(a.nombre)} · ${esc(fecha(m.fecha))}</small></div>`).join("");
  return `<div class="of-chat">${ms || `<p class="vacio">Escríbele a ${esc(a.nombre)}. Te responderá la próxima vez que lo pongas a trabajar en Claude.</p>`}</div>
    <form class="of-form fila" data-form="msg" data-ag="${a.id}"><input name="texto" maxlength="4000" required placeholder="Mensaje para ${esc(a.nombre)}…" aria-label="Mensaje"><button class="btn" type="submit">Enviar</button></form>`;
}

function vistaRevisar() {
  const lista = of.para_revisar;
  return `<div class="card of-intro"><h2>📬 Para revisar</h2><p>Lo que entregaron tus agentes. Ábrelo, apruébalo o pide cambios: los cambios vuelven como encargo al agente.</p></div>
    ${lista.length ? lista.map((e) => `<div class="card of-rev">${tarjetaEntrega(e, true)}</div>`).join("") :
      `<div class="card"><p class="vacio">No hay nada pendiente de revisar. Pon a trabajar a la oficina en Claude y aquí aparecerán sus entregas.</p>
        <a class="btn" href="${urlClaude(PROMPT_TODOS)}" target="_blank" rel="noopener">▶ Poner a trabajar a toda la oficina</a></div>`}
    ${historial()}`;
}

function historial() {
  const todas = of.agentes.flatMap((a) => a.entregas).filter((e) => e.estado !== "revision").sort((x, y) => (x.creada < y.creada ? 1 : -1)).slice(0, 20);
  return todas.length ? `<h2 class="of-h2">Entregas anteriores</h2>${todas.map((e) => `<div class="card of-rev">${tarjetaEntrega(e, true)}</div>`).join("")}` : "";
}

function vistaTablero() {
  const tareas = of.agentes.flatMap((a) => a.tareas);
  const cols = ["pendiente", "en_curso", "revision", "hecha"].map((e) => {
    const ts = tareas.filter((t) => t.estado === e);
    return `<div class="card of-col"><h3>${esc(of.estados[e])} <small>${ts.length}</small></h3>${listaTareas(e === "hecha" ? ts.slice(-15) : ts, true)}</div>`;
  }).join("");
  const opciones = of.agentes.map((a) => `<option value="${a.id}">${a.emoji} ${esc(a.nombre)} · ${esc(a.rol)}</option>`).join("");
  return `<form class="card of-form of-form-g" data-form="tarea">
      <select name="agente" aria-label="Agente">${opciones}</select>
      <input name="titulo" maxlength="140" required placeholder="Nuevo encargo…" aria-label="Encargo">
      <button class="btn" type="submit">${ico("mas")}Encargar</button></form>
    <div class="of-kanban">${cols}</div>`;
}

function vistaAyuda() {
  if (conector === null) { conector = ""; api("/api/oficina/conector").then((r) => { conector = r.url; if (tab === "ayuda") pintar(); }).catch(() => {}); }
  return `<div class="card of-ayuda">
    <h2>Cómo funciona tu oficina</h2>
    <ol>
      <li><b>Cada agente tiene su escritorio</b>, su misión y su lista de encargos. Tócalo para ver su panel.</li>
      <li><b>El cerebro es Claude</b> (tu plan Pro, sin pagar API). Pulsa «▶ Poner a trabajar en Claude»: se abre un chat con la orden lista. Claude hace las tareas y deja cada trabajo aquí.</li>
      <li><b>Tú revisas</b> en «Para revisar»: apruebas o pides cambios.</li>
      <li><b>Tomás, Lucía y Luis trabajan solos</b>: sus reportes de pendientes, de tus finanzas personales y de las finanzas del colegio se actualizan sin que hagas nada.</li>
    </ol>
    <h3>Conectar Claude (una sola vez)</h3>
    <ol>
      <li>Abre <a href="https://claude.ai/settings/connectors" target="_blank" rel="noopener">claude.ai/settings/connectors</a> y toca «Agregar conector personalizado».</li>
      <li>Nombre: <b>Mi Oficina IA</b>. URL: <code class="of-url">${esc(conector || "cargando…")}</code> <button class="btn chico sec" data-acc="copiar-url">📋 Copiar</button></li>
      <li>Crea un proyecto en Claude llamado «Oficina IA» y activa el conector en el botón de herramientas.</li>
    </ol>
    <p class="of-nota">Ese enlace es como una contraseña: no lo compartas.</p>
    <h3>Frases útiles en el chat</h3>
    <ul><li>«Pon a trabajar a toda la oficina»</li><li>«Vera, hazme el guion del video sobre…»</li><li>«Tomás, ¿qué tengo pendiente hoy?»</li>
      <li>«Lucía, ¿cómo van mis finanzas este mes?»</li><li>«Nico y Sofía, investiguen cómo ganar 500 soles al mes con IA»</li></ul>
  </div>`;
}

// ---------------------------------------------------------------- eventos
function elegir(id) { sel = id; guardar("sel", sel); subtab = "resumen"; abierta = null; pintar(); const p = $(".of-panel"); if (p && window.innerWidth < 900) p.scrollIntoView({ behavior: "smooth", block: "start" }); }

$$("#of-tabs, #of-nav").forEach((n) => n.addEventListener("click", (e) => {
  const b = e.target.closest("[data-t]"); if (!b) return;
  tab = b.dataset.t; guardar("tab", tab); abierta = null; pintar(); window.scrollTo({ top: 0 });
}));
$("#of-recargar").onclick = () => { toast("Actualizando…"); cargar(true); };
document.addEventListener("visibilitychange", () => { if (!document.hidden) cargar(); });
setInterval(() => { if (!document.hidden && !document.activeElement.matches("input, textarea")) cargar(); }, 60000);

$("#of-cuerpo").addEventListener("click", async (e) => {
  const p = e.target.closest("[data-ag]:not(form)");
  if (p) { elegir(p.dataset.ag); if (subtab === "chat") api(`/api/oficina/agentes/${p.dataset.ag}`, {}).catch(() => {}); return; }
  const s = e.target.closest("[data-sub]");
  if (s) { subtab = s.dataset.sub; abierta = null; pintar(); if (subtab === "chat") { api(`/api/oficina/agentes/${sel}`, {}).catch(() => {}); const c = $(".of-chat"); if (c) c.scrollTop = c.scrollHeight; } return; }
  const b = e.target.closest("[data-acc]");
  if (!b || b.disabled) return;
  const id = b.dataset.id, acc = b.dataset.acc;
  if (acc === "abrir") { abierta = abierta === id ? null : id; pintar(); return; }
  if (acc === "pausa") { const a = agente(id); await accion(`/api/oficina/agentes/${id}`, { pausa: !a.pausa }, a.pausa ? `${a.nombre} vuelve al trabajo` : `${a.nombre} en pausa`); return; }
  if (acc === "estado") { await accion(`/api/oficina/tareas/${id}`, { estado: b.dataset.e }); return; }
  if (acc === "borrar-t") { if (confirm("¿Borrar esta tarea?")) await accion(`/api/oficina/tareas/${id}`, { borrar: true }, "Tarea borrada"); return; }
  if (acc === "aprobar") { await accion(`/api/oficina/entregas/${id}`, { aprobar: true }, "¡Aprobada! ✓"); return; }
  if (acc === "cambios") {
    const inp = document.querySelector(`.of-cambio[data-para="${id}"]`);
    await accion(`/api/oficina/entregas/${id}`, { aprobar: false, comentario: inp ? inp.value : "" }, "Listo: el agente lo corregirá"); return;
  }
  if (acc === "borrar-e") { if (confirm("¿Borrar esta entrega?")) await accion(`/api/oficina/entregas/${id}`, { borrar: true }, "Entrega borrada"); return; }
  if (acc === "copiar") {
    const en = of.agentes.flatMap((a) => a.entregas).find((x) => x.id === id);
    try { await navigator.clipboard.writeText(en.contenido); toast("Copiado"); } catch (err) { toast("No se pudo copiar"); }
    return;
  }
  if (acc === "voz-e") {
    const en = of.agentes.flatMap((a) => a.entregas).find((x) => x.id === id);
    if (en) { vozTexto[en.agente] = limpiarMd(en.contenido).slice(0, 5000); sel = en.agente; guardar("sel", sel); tab = "oficina"; guardar("tab", tab); subtab = "voz"; abierta = null; pintar();
      toast(en.contenido.length > 5000 ? "Texto copiado (recortado a 5000 letras): deja solo la narración" : "Revisa el texto y toca «Generar audio»"); }
    return;
  }
  if (acc === "voz-borrar") { if (confirm("¿Borrar este audio?")) await accionVoz(`/api/oficina/voz/audios/${id}`, {}, "Audio borrado"); return; }
  if (acc === "voz-salir") { if (confirm(`¿Desconectar ElevenLabs de ${agente(id).nombre}? Sus audios se quedan.`)) await accionVoz("/api/oficina/voz/desconectar", { agente: id }, "ElevenLabs desconectado"); return; }
  if (acc === "voz-motor") { await accionVoz("/api/oficina/voz/motor", { agente: id, motor: b.dataset.m }, b.dataset.m === "estudio" ? "Ahora usa Mi Estudio de Voz" : "Ahora usa ElevenLabs"); return; }
  if (acc === "voz-cambiar") { vozCambiar[id] = true; pintar(); return; }
  if (acc === "voz-no-cambiar") { vozCambiar[id] = false; pintar(); return; }
  if (acc === "copiar-url") { try { await navigator.clipboard.writeText(conector); toast("Enlace copiado"); } catch (err) { toast("No se pudo copiar"); } }
});

$("#of-cuerpo").addEventListener("change", async (e) => {
  const s = e.target.closest("[data-voz-sel]");
  if (s) await accionVoz("/api/oficina/voz/elegir", { agente: s.dataset.vozSel, voz: s.value }, "Voz cambiada");
});
$("#of-cuerpo").addEventListener("input", (e) => {
  const f = e.target.closest("form[data-form=voz-gen]");
  if (f && e.target.name === "texto") { vozTexto[f.dataset.ag] = e.target.value; const c = f.querySelector(".of-cuenta"); if (c) c.textContent = c.textContent.replace(/^\d+/, e.target.value.length); }
});

$("#of-cuerpo").addEventListener("keydown", (e) => {
  const p = e.target.closest && e.target.closest(".of-puesto");
  if (p && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); elegir(p.dataset.ag); }
});

$("#of-cuerpo").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, d = Object.fromEntries(new FormData(f)), boton = f.querySelector("[type=submit]");
  if (boton) boton.disabled = true;
  if (f.dataset.form === "tarea") {
    const r = await accion("/api/oficina/tareas", { agente: d.agente || f.dataset.ag, titulo: d.titulo, detalle: d.detalle || "" }, "Encargo creado");
    if (r && tab === "oficina") { subtab = "tareas"; pintar(); }
  } else if (f.dataset.form === "voz-clave") {
    const r = await accionVoz("/api/oficina/voz/conectar", { clave: d.clave, agente: f.dataset.ag, ambas: !!d.ambas }, d.ambas ? "¡ElevenLabs conectado para Vera y Ana!" : `¡ElevenLabs conectado para ${agente(f.dataset.ag).nombre}!`);
    if (r) { vozCambiar[f.dataset.ag] = false; pintar(); }
    if (!r && boton && document.body.contains(boton)) boton.disabled = false;
  } else if (f.dataset.form === "voz-gen") {
    vozTexto[f.dataset.ag] = d.texto;
    if (boton) boton.textContent = "Generando… (puede tardar)";
    const r = await accionVoz("/api/oficina/voz/generar", { agente: f.dataset.ag, texto: d.texto, titulo: d.titulo, modelo: d.modelo }, "🎙️ ¡Audio listo!");
    if (r) { vozTexto[f.dataset.ag] = ""; pintar(); }
  } else if (f.dataset.form === "msg") {
    const r = await accion("/api/oficina/mensajes", { agente: f.dataset.ag, texto: d.texto }, "Mensaje enviado");
    if (r) { const c = $(".of-chat"); if (c) c.scrollTop = c.scrollHeight; const i = $(".of-form.fila input"); if (i) i.focus(); }
  }
  if (boton && document.body.contains(boton)) boton.disabled = false;
});

pintar();
cargar();
