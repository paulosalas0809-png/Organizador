"use strict";
// «Mi ciudad»: hábitos, misiones, logros, tienda, aprende hoy y la ciudad que crece con tu XP.
// Usa las utilidades de base.js: $, $$, esc, api, toast, guardar, leer, ico.

let juego = leer("juego", null);
let cdTab = leer("cd-tab", "ciudad");
let cdFiltroH = leer("cd-filtro-h", "hoy");
let cdEdif = null;
let cdQuiz = {};
let cdEditar = null;   // id del hábito que se está editando
let cdAnimo = null;    // ánimo elegido en el diario antes de guardar
let cdDiarioEditar = false;
let cdRutina = null;                       // vista de la rutina que vino del servidor
let cdRutinaDia = leer("cd-rutina-dia", "hoy");
let cdEf = leer("cd-ef", "30");
let cdCargandoRutina = false;
let cdDiseno = null;   // copia de trabajo mientras editas tu ciudad

const CD_LETRAS = ["L", "M", "M", "J", "V", "S", "D"];
const CD_DIAS = ["lun", "mar", "mie", "jue", "vie", "sab", "dom"];

async function cargarCiudad() {
  try { juego = await api("/api/juego"); guardar("juego", juego); } catch (e) { if (!juego) return; }
  pintarCiudad();
}

async function accionJuego(ruta, cuerpo, metodo) {
  try {
    const r = await api(ruta, cuerpo, metodo);
    juego = r.estado; guardar("juego", juego);
    pintarCiudad();
    celebrar(r.res);
    return r.res || {};
  } catch (e) { toast(e.message); return null; }
}

// Premio por algo hecho en otra sección (tarea, agenda, estudio, enfoque)
function premioCiudad(res) {
  if (!res) return;
  celebrar(res);
  cargarCiudad();
}

// ---------------------------------------------------------------- celebraciones

function celebrar(res) {
  if (!res) return;
  const caja = $("#pops");
  const pop = (txt, cls, retraso) => setTimeout(() => {
    const d = document.createElement("div");
    d.className = "pop " + cls; d.textContent = txt;
    caja.appendChild(d);
    setTimeout(() => d.remove(), 1700);
  }, retraso);
  if (res.xp > 0) pop(`+${res.xp} XP`, "xp", 0);
  if (res.monedas > 0) pop(`+${res.monedas} 🪙`, "mon", 160);
  if (res.escudo) fiesta("🛡️ Racha salvada", `Un escudo protegió tu racha (${res.escudo}).`);
  if (res.edificio) fiesta(`🏗️ ${res.edificio.nombre} · nivel ${res.edificio.nivel}`, "Un edificio de tu ciudad creció.");
  if (res.nivel_nuevo) fiesta(`⭐ ¡Nivel ${res.nivel_nuevo}!`, "Sigue así: tu ciudad se agranda.");
  (res.logros || []).forEach((l) => fiesta(`${l.icono} ${l.nombre}`, `Logro desbloqueado · +${l.monedas} monedas`));
  if (res.hito) fiesta(`🔥 ${res.hito.titulo}`, `${res.hito.mensaje} +${res.hito.monedas} monedas`);
  if (res.tema_completo) fiesta(`📘 ${res.tema_completo}`, "¡Hiciste las 5 misiones de la semana!");
  if (res.estatua) fiesta(`🗽 ${res.estatua}`, "Nueva estatua para tu colección.");
  if (res.regalo) fiesta(`${res.regalo.icono} ${res.regalo.nombre}`, "Regalo del adviento: ya está en tu ciudad.");
  if (res.rutina_completa) fiesta("🗓️ ¡Rutina cumplida!", "Hiciste todo lo que planeaste hoy · +40 XP · +25 monedas");
  if (res.bienvenida) fiesta("👋 ¡Qué bueno verte!", `Volviste después de ${res.bienvenida} días · +20 monedas`);
}

const colaFiesta = [];
function fiesta(titulo, texto) {
  colaFiesta.push([titulo, texto]);
  if (colaFiesta.length === 1) mostrarFiesta();
}
function mostrarFiesta() {
  const f = $("#fiesta");
  if (!colaFiesta.length) { f.hidden = true; return; }
  const [titulo, texto] = colaFiesta[0];
  f.innerHTML = `<strong>${esc(titulo)}</strong><span>${esc(texto)}</span>`;
  f.hidden = false;
  f.classList.remove("ver"); void f.offsetWidth; f.classList.add("ver");
  setTimeout(() => { colaFiesta.shift(); mostrarFiesta(); }, 2600);
}

// ---------------------------------------------------------------- pintar

function pintarCiudad() {
  if (!juego) return;
  const pend = juego.habitos.filter((h) => !h.archivado && h.toca_hoy && !h.hecho_hoy).length;
  $$("#nav-ciudad, #nav-ciudad-cel").forEach((el) => { el.textContent = pend || ""; });
  $("#cd-sub").textContent = `Nivel ${juego.nivel} · ${juego.xp_hoy} XP hoy`;
  pintarStats();
  $$("#cd-tabs [data-t], #cd-nav [data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === cdTab));
  const vistas = { ciudad: vistaMapa, rutina: vistaRutina, habitos: vistaHabitos, misiones: vistaMisiones, logros: vistaLogros, tienda: vistaTienda, aprende: vistaAprende };
  $("#cd-cuerpo").innerHTML = (vistas[cdTab] || vistaMapa)();
}

function pintarStats() {
  const pct = Math.round(100 * juego.xp_nivel / juego.xp_pide);
  $("#cd-stats").innerHTML = `
    <div class="cd-nivel">
      <div class="cd-anillo" style="--p:${pct}"><b>${juego.nivel}</b></div>
      <div class="cd-nivel-txt"><strong>Nivel ${juego.nivel}</strong>
        <div class="cd-barra"><i style="width:${pct}%"></i></div>
        <span class="sub">${juego.xp_nivel} / ${juego.xp_pide} XP para el nivel ${juego.nivel + 1}</span></div>
    </div>
    <div class="cd-stat"><span>🪙</span><div><b>${juego.monedas}</b><small>monedas</small></div></div>
    <div class="cd-stat"><span>🔥</span><div><b>${juego.dias_activos}</b><small>${juego.dias_activos === 1 ? "día activo" : "días activos"}</small></div></div>
    <div class="cd-stat"><span>🛡️</span><div><b>${juego.escudos}</b><small>${juego.escudos === 1 ? "escudo" : "escudos"}</small></div></div>`;
}

// ---------------------------------------------------------------- la ciudad (dibujo isométrico)

const T = 48, OX = 228, OY = 122;
const iso = (x, y, z = 0) => [+((x - y) * T / 2 + OX).toFixed(1), +((x + y) * T / 4 + OY - z).toFixed(1)];
const P = (...pts) => pts.map((p) => p.join(",")).join(" ");

const LOTES = {
  disciplina: { x: 1, y: 1, w: 2, d: 2 },
  aprendizaje: { x: 5, y: 0, w: 2, d: 2 },
  finanzas: { x: 7, y: 2, w: 2, d: 2 },
  fisico: { x: 0, y: 5, w: 2, d: 2 },
  social: { x: 2, y: 7, w: 2, d: 2 },
  bienestar: { x: 6, y: 6, w: 2, d: 2 },
};
const ESTILO = {
  aprendizaje: { izq: "#e4cfa3", der: "#cdb486", top: "#f3e6c8", techo: ["#3b6ea8", "#2c5687"] },
  fisico: { izq: "#eeeae3", der: "#d4cdc1", top: "#f7f4ee", techo: ["#e0453a", "#b9342b"] },
  disciplina: { izq: "#cfd6dd", der: "#aab5c0", top: "#e2e7ec", techo: ["#0f766e", "#0b5a54"] },
  finanzas: { izq: "#e8edf1", der: "#c6d0d8", top: "#f4f7f9", techo: ["#475569", "#334155"] },
  social: { izq: "#f0c48e", der: "#d6a468", top: "#f8dcb6", techo: ["#b45309", "#92400e"] },
  bienestar: { izq: "#bfe9d4", der: "#9fd8bd", top: "#dcf5e9", techo: ["#34d399", "#10b981"] },
};
const SLOTS = {
  arbol: [[0.5, 0.5], [3.5, 0.6], [0.6, 3.5], [8.5, 0.6], [5.6, 8.5], [8.5, 5.6], [0.6, 8.4], [3.5, 5.6]],
  flores: [[3.0, 0.4], [0.4, 3.0], [5.3, 2.5], [2.5, 5.3], [6.5, 5.4], [5.4, 6.5]],
  farol: [[3.85, 1.0], [5.15, 7.8], [1.0, 5.15], [7.8, 3.85], [3.85, 7.8], [7.8, 5.15]],
  banca: [[3.35, 4.6], [5.65, 4.4], [4.4, 3.35], [4.6, 5.65]],
};

function prisma(x, y, w, d, h, z, c) {
  const a = iso(x, y + d, z), b = iso(x + w, y + d, z), cc = iso(x + w, y, z);
  const at = iso(x, y + d, z + h), bt = iso(x + w, y + d, z + h), ct = iso(x + w, y, z + h), dt = iso(x, y, z + h);
  return `<polygon points="${P(a, b, bt, at)}" fill="${c.izq}"/><polygon points="${P(b, cc, ct, bt)}" fill="${c.der}"/>` +
    `<polygon points="${P(at, bt, ct, dt)}" fill="${c.top}"/>`;
}

function piramide(x, y, w, d, z, alto, colores) {
  const at = iso(x, y + d, z), bt = iso(x + w, y + d, z), ct = iso(x + w, y, z), dt = iso(x, y, z);
  const ap = iso(x + w / 2, y + d / 2, z + alto);
  return `<polygon points="${P(dt, at, ap)}" fill="${colores[1]}"/><polygon points="${P(dt, ct, ap)}" fill="${colores[1]}"/>` +
    `<polygon points="${P(at, bt, ap)}" fill="${colores[0]}"/><polygon points="${P(bt, ct, ap)}" fill="${colores[1]}"/>`;
}

function ventanas(x, y, w, d, z, pisos, color) {
  let s = "";
  for (let p = 0; p < pisos; p++) {
    const v1 = z + 5 + p * 14, v2 = v1 + 7;
    const n = Math.max(2, Math.round(w * 2));
    for (let i = 0; i < n; i++) {
      const u1 = (i + 0.3) / n, u2 = (i + 0.7) / n;
      s += `<polygon points="${P(iso(x + u1 * w, y + d, v1), iso(x + u2 * w, y + d, v1), iso(x + u2 * w, y + d, v2), iso(x + u1 * w, y + d, v2))}" fill="${color}"/>`;
      s += `<polygon points="${P(iso(x + w, y + u1 * d, v1), iso(x + w, y + u2 * d, v1), iso(x + w, y + u2 * d, v2), iso(x + w, y + u1 * d, v2))}" fill="${color}" opacity=".85"/>`;
    }
  }
  return s;
}

function toldo(x, y, w, d, z, c1, c2) {
  // toldo a rayas sobre la cara delantera izquierda
  let s = "";
  const n = 6;
  for (let i = 0; i < n; i++) {
    const u1 = i / n, u2 = (i + 1) / n;
    s += `<polygon points="${P(iso(x + u1 * w, y + d, z), iso(x + u2 * w, y + d, z), iso(x + u2 * w, y + d + 0.3, z - 7), iso(x + u1 * w, y + d + 0.3, z - 7))}" fill="${i % 2 ? c2 : c1}"/>`;
  }
  return s;
}

function arbol(x, y, escala = 1) {
  const [bx, by] = iso(x, y);
  const r = 9 * escala;
  return `<g class="cd-arbol"><ellipse cx="${bx}" cy="${by}" rx="${r * 0.8}" ry="${r * 0.35}" fill="rgba(0,0,0,.12)"/>` +
    `<rect x="${bx - 1.6}" y="${by - 12 * escala}" width="3.2" height="${12 * escala}" fill="#7c4a24"/>` +
    `<circle cx="${bx}" cy="${by - 16 * escala}" r="${r}" fill="#2f9e5b"/><circle cx="${bx - 3 * escala}" cy="${by - 19 * escala}" r="${r * 0.6}" fill="#43b96e"/></g>`;
}

// ---- personalización: colores, suelos y objetos movibles
const personal = () => cdDiseno || (juego && juego.personal) || { lugares: {}, suelo: "pasto", techos: {}, nombre: "" };
function oscurecer(hex, f = 0.78) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f).toString(16).padStart(2, "0"));
  return "#" + c.join("");
}
function estiloCat(cat) {
  const t = (personal().techos || {})[cat];
  return t ? { ...ESTILO[cat], techo: [t, oscurecer(t)] } : ESTILO[cat];
}
const COLORES_TECHO = ["#e0453a", "#f97316", "#eab308", "#22c55e", "#0f766e", "#0ea5e9", "#3b6ea8", "#8b5cf6", "#ec4899", "#475569", "#78350f", "#111827"];
const SUELO_COL = {
  pasto: { dia: "#8fd19e", noche: "#3f7d5a", lote: "#7fc98f" },
  primavera: { dia: "#bde8a6", noche: "#4c7a45", lote: "#a9dd90", puntos: ["#f9a8d4", "#fde68a", "#ffffff"] },
  arena: { dia: "#f1dca6", noche: "#8a7a4f", lote: "#e6cc8c", borde: "#7dd3fc" },
  otono: { dia: "#e3b574", noche: "#7a5530", lote: "#d9a25c", puntos: ["#c2410c", "#b45309", "#facc15"] },
  nieve: { dia: "#eef4fb", noche: "#8aa0b8", lote: "#dde8f4", puntos: ["#ffffff"] },
  magia: { dia: "#c4b5fd", noche: "#4c3d8a", lote: "#b4a3f7", puntos: ["#fef08a", "#f0abfc", "#ffffff"] },
};
const suelo = () => SUELO_COL[personal().suelo] || SUELO_COL.pasto;
const DEF_LUGAR = {
  arbol: [[0.5, 0.5], [3.5, 0.6], [0.6, 3.5], [8.5, 0.6], [5.6, 8.5], [8.5, 5.6], [0.6, 8.4], [3.5, 5.6], [2.5, 3.5], [6.5, 3.5]],
  flores: [[3.0, 0.4], [0.4, 3.0], [5.3, 2.5], [2.5, 5.3], [6.5, 5.4], [5.4, 6.5]],
  farol: [[3.85, 1.0], [5.15, 7.8], [1.0, 5.15], [7.8, 3.85], [3.85, 7.8], [7.8, 5.15]],
  banca: [[3.35, 4.6], [5.65, 4.4], [4.4, 3.35], [4.6, 5.65]],
  fuente: [[5.65, 5.65]], estatua: [[3.3, 3.3]], pino: [[3.3, 5.7]], chocolatada: [[5.7, 3.3]], nacimiento: [[2.55, 3.5]],
  palmera: [[8.5, 1.5], [1.5, 8.5], [0.5, 4.5], [8.5, 4.5], [4.5, 0.5], [4.5, 8.5]],
  arbusto: [[2.5, 0.5], [0.5, 2.5], [6.5, 1.5], [1.5, 6.5], [8.5, 7.5], [7.5, 8.5], [2.5, 4.5], [6.5, 4.5], [4.5, 2.5], [4.5, 6.5]],
  kiosko: [[7.5, 0.5], [0.5, 7.5]],
};
const ICONO_OBJ = { arbol: "🌳", flores: "🌷", farol: "🏮", banca: "🪑", fuente: "⛲", estatua: "🗿", pino: "🎄", chocolatada: "☕", nacimiento: "🌟", palmera: "🌴", arbusto: "🌿", kiosko: "🏪" };
const NOMBRE_OBJ = { arbol: "Árbol", flores: "Flores", farol: "Farol", banca: "Banca", fuente: "Fuente", estatua: "Estatua", pino: "Pino navideño", chocolatada: "Chocolatada", nacimiento: "Nacimiento", palmera: "Palmera", arbusto: "Arbusto", kiosko: "Kiosko" };
function cuantos(item) {
  const d = (juego.decor || {})[item] || 0;
  return item === "arbol" ? Math.min(DEF_LUGAR.arbol.length, d + ((juego.personal || {}).arboles_gratis ?? 2)) : d;
}
function posiciones(item) {
  const guard = (personal().lugares || {})[item] || [];
  const def = DEF_LUGAR[item] || [];
  const out = [];
  for (let i = 0; i < cuantos(item); i++) out.push(i < guard.length ? guard[i] : (def[i] || def[def.length - 1] || [4.5, 4.5]));
  return out;
}
const DIBUJO = {
  arbol: (x, y) => arbol(x, y),
  flores: (x, y) => { const [px, py] = iso(x, y); return `<ellipse cx="${px}" cy="${py}" rx="7" ry="3.5" fill="#8b5e34"/><circle cx="${px - 3}" cy="${py - 3}" r="2.6" fill="#f472b6"/><circle cx="${px + 2}" cy="${py - 4}" r="2.6" fill="#facc15"/><circle cx="${px + 4}" cy="${py - 1}" r="2.4" fill="#fb7185"/>`; },
  farol: (x, y, noche) => { const [px, py] = iso(x, y); return (noche ? `<circle cx="${px}" cy="${py - 20}" r="11" fill="#fde68a" opacity=".35"/>` : "") +
    `<rect x="${px - 1}" y="${py - 20}" width="2" height="20" fill="#334155"/><circle cx="${px}" cy="${py - 21}" r="3" fill="${noche ? "#fde68a" : "#e2e8f0"}" stroke="#334155"/>`; },
  banca: (x, y) => prisma(x - 0.25, y - 0.08, 0.5, 0.16, 4, 0, { izq: "#a16207", der: "#854d0e", top: "#ca8a04" }),
  fuente: (x, y) => { const [px, py] = iso(x, y); return `<ellipse cx="${px}" cy="${py}" rx="17" ry="8.5" fill="#cbd5e1" stroke="#94a3b8"/><ellipse cx="${px}" cy="${py - 1}" rx="13" ry="6" fill="#60a5fa"/>` +
    `<rect x="${px - 2}" y="${py - 12}" width="4" height="11" fill="#cbd5e1"/><path d="M${px} ${py - 12}q-6 -5 -8 3M${px} ${py - 12}q6 -5 8 3" stroke="#93c5fd" stroke-width="2" fill="none"/>`; },
  estatua: (x, y) => prisma(x - 0.2, y - 0.2, 0.4, 0.4, 8, 0, { izq: "#cbd5e1", der: "#94a3b8", top: "#e2e8f0" }) +
    `<text x="${iso(x, y)[0]}" y="${iso(x, y)[1] - 9}" text-anchor="middle" font-size="16">🗿</text>`,
  pino: (x, y, noche) => pino(x, y, noche),
  chocolatada: (x, y) => prisma(x - 0.3, y - 0.2, 0.6, 0.4, 9, 0, { izq: "#92400e", der: "#78350f", top: "#b45309" }) +
    toldo(x - 0.3, y - 0.2, 0.6, 0.4, 16, "#dc2626", "#fff") + `<text x="${iso(x, y)[0]}" y="${iso(x, y)[1] - 14}" text-anchor="middle" font-size="11">☕</text>`,
  nacimiento: (x, y) => prisma(x - 0.3, y - 0.25, 0.6, 0.5, 9, 0, { izq: "#a16207", der: "#854d0e", top: "#ca8a04" }) +
    piramide(x - 0.3, y - 0.25, 0.6, 0.5, 9, 8, ["#78350f", "#5b2a0c"]) + `<text x="${iso(x, y)[0]}" y="${iso(x, y)[1] - 20}" text-anchor="middle" font-size="10">🌟</text>`,
  palmera: (x, y) => { const [px, py] = iso(x, y); return `<ellipse cx="${px}" cy="${py}" rx="7" ry="3" fill="rgba(0,0,0,.12)"/><path d="M${px} ${py}q2 -12 -1 -24" stroke="#92400e" stroke-width="3" fill="none" stroke-linecap="round"/>` +
    [[-13, -2], [13, -2], [-9, 5], [9, 5], [0, -9]].map(([dx, dy]) => `<path d="M${px - 1} ${py - 24}q${dx / 2} ${dy - 6} ${dx} ${dy + 4}" stroke="#16a34a" stroke-width="4" fill="none" stroke-linecap="round"/>`).join("") +
    `<circle cx="${px - 2}" cy="${py - 22}" r="1.8" fill="#78350f"/><circle cx="${px + 1}" cy="${py - 21}" r="1.8" fill="#78350f"/>`; },
  arbusto: (x, y) => { const [px, py] = iso(x, y); return `<ellipse cx="${px}" cy="${py}" rx="8" ry="3" fill="rgba(0,0,0,.12)"/><circle cx="${px - 4}" cy="${py - 4}" r="5" fill="#2f9e5b"/><circle cx="${px + 4}" cy="${py - 4}" r="5" fill="#25844b"/><circle cx="${px}" cy="${py - 8}" r="5.5" fill="#43b96e"/>`; },
  kiosko: (x, y) => prisma(x - 0.35, y - 0.3, 0.7, 0.6, 11, 0, { izq: "#fde68a", der: "#facc15", top: "#fef3c7" }) +
    toldo(x - 0.35, y - 0.3, 0.7, 0.6, 18, "#0ea5e9", "#fff") + `<text x="${iso(x, y)[0]}" y="${iso(x, y)[1] - 22}" text-anchor="middle" font-size="10">🏪</text>`,
};
// cuadros donde se puede poner un objeto (no encima de edificios ni del ayuntamiento)
function celdaLibre(i, j) {
  if (i === 4 && j === 4) return false;
  for (const L of Object.values(LOTES)) if (i >= L.x && i < L.x + L.w && j >= L.y && j < L.y + L.d) return false;
  return true;
}

function dibujarEdificio(cat, nivel, noche) {
  const L = LOTES[cat], e = estiloCat(cat);
  const luz = noche ? "#fde68a" : "#9cc3e6";
  const [cx, cy] = iso(L.x + L.w / 2, L.y + L.d / 2);
  let s = `<g class="cd-lote${cdEdif === cat ? " sel" : ""}" data-cat="${cat}" role="button" tabindex="0" aria-label="${esc(juego.categorias[cat].edificio)}">`;
  // terreno
  s += `<polygon points="${P(iso(L.x, L.y), iso(L.x + L.w, L.y), iso(L.x + L.w, L.y + L.d), iso(L.x, L.y + L.d))}" fill="${nivel ? suelo().lote : "#c9a97b"}" stroke="rgba(0,0,0,.08)"/>`;
  if (!nivel) {
    for (const [u, v] of [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]]) {
      const [px, py] = iso(L.x + u * L.w, L.y + v * L.d);
      s += `<rect x="${px - 1}" y="${py - 9}" width="2" height="9" fill="#8b5e34"/>`;
    }
    s += `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="16">🚧</text></g>`;
    return s;
  }
  const m = 0.18, x = L.x + m, y = L.y + m, w = L.w - 2 * m, d = L.d - 2 * m;
  let techo = 0;
  if (cat === "bienestar") {
    // jardín: setos, flores y un invernadero desde el nivel 3
    s += prisma(L.x + 0.1, L.y + 0.1, L.w - 0.2, 0.18, 6, 0, { izq: "#2f9e5b", der: "#25844b", top: "#43b96e" });
    s += prisma(L.x + 0.1, L.y + 0.1, 0.18, L.d - 0.2, 6, 0, { izq: "#2f9e5b", der: "#25844b", top: "#43b96e" });
    if (nivel >= 3) s += `<g opacity=".85">${prisma(L.x + 0.7, L.y + 0.5, 0.9, 0.8, 16, 0, { izq: "#a7f3d0", der: "#6ee7b7", top: "#d1fae5" })}</g>` +
      piramide(L.x + 0.7, L.y + 0.5, 0.9, 0.8, 16, 9, ["#d1fae5", "#a7f3d0"]);
    const flores = ["#f472b6", "#facc15", "#fb7185", "#a78bfa"];
    for (let i = 0; i < 3 + nivel; i++) {
      const [px, py] = iso(L.x + 0.4 + (i * 0.37) % 1.4, L.y + 1.2 + ((i * 0.53) % 0.7));
      s += `<circle cx="${px}" cy="${py - 2}" r="2.6" fill="${flores[i % 4]}"/>`;
    }
    for (let i = 0; i < Math.min(4, nivel); i++) s += arbol(L.x + 0.45 + (i % 2) * 1.1, L.y + 0.45 + Math.floor(i / 2) * 1.15, 0.75);
    techo = nivel >= 3 ? 30 : 14;
  } else if (cat === "disciplina") {
    // torre del reloj: base ancha y torre angosta que crece
    const hb = 16, ht = 22 + 12 * nivel;
    s += prisma(x, y, w, d, hb, 0, e) + ventanas(x, y, w, d, 0, 1, luz);
    const tx = L.x + 0.6, ty = L.y + 0.6, tw = 0.8, td = 0.8;
    s += prisma(tx, ty, tw, td, ht, hb, e);
    const [rx, ry] = iso(tx + tw / 2, ty + td, hb + ht - 12);
    s += `<ellipse cx="${rx}" cy="${ry}" rx="6.5" ry="6" fill="#fff" stroke="#0f766e" stroke-width="1.4"/>` +
      `<path d="M${rx} ${ry}v-4M${rx} ${ry}l3 1.5" stroke="#0b2233" stroke-width="1.3" stroke-linecap="round"/>`;
    s += piramide(tx, ty, tw, td, hb + ht, 18, e.techo);
    techo = hb + ht + 18;
  } else {
    const pisos = Math.min(4, 1 + Math.floor(nivel / 2));
    const h = 10 + pisos * 14;
    s += prisma(x, y, w, d, h, 0, e) + ventanas(x, y, w, d, 0, pisos, luz);
    if (cat === "finanzas" || cat === "aprendizaje") {
      // columnas en la fachada
      for (let i = 1; i < 5; i++) {
        const [a1, b1] = iso(x + (i / 5) * w, y + d, 0), [, b2] = iso(x + (i / 5) * w, y + d, 12);
        s += `<line x1="${a1}" y1="${b1}" x2="${a1}" y2="${b2}" stroke="#fff" stroke-width="2.4" opacity=".9"/>`;
      }
    }
    if (cat === "fisico") s += toldo(x, y, w, d, 13, "#e0453a", "#fff");
    if (cat === "social") s += toldo(x, y, w, d, 13, "#f97316", "#fff7ed");
    const alto = cat === "fisico" ? 10 : 16;
    s += piramide(x, y, w, d, h, alto, e.techo);
    techo = h + alto;
    if (nivel >= 5) s += prisma(x + w - 0.55, y + 0.05, 0.5, 0.5, 14, h, e) + piramide(x + w - 0.55, y + 0.05, 0.5, 0.5, h + 14, 8, e.techo);
  }
  // bandera desde el nivel 4, estrella en el 6
  const [ax, ay] = iso(L.x + L.w / 2, L.y + L.d / 2, techo);
  if (nivel >= 4) s += `<line x1="${ax}" y1="${ay}" x2="${ax}" y2="${ay - 16}" stroke="#475569" stroke-width="1.4"/><path d="M${ax} ${ay - 16}h10l-3 3 3 3h-10z" fill="#0ea5e9"/>`;
  if (nivel >= 6) s += `<text x="${ax}" y="${ay - 20}" text-anchor="middle" font-size="12">⭐</text>`;
  // letrero con ícono y nivel
  s += `<g class="cd-letrero"><rect x="${cx - 19}" y="${cy + 14}" width="38" height="16" rx="8" fill="rgba(255,255,255,.92)" stroke="rgba(11,34,51,.12)"/>` +
    `<text x="${cx - 7}" y="${cy + 26}" text-anchor="middle" font-size="10">${juego.categorias[cat].icono}</text>` +
    `<text x="${cx + 8}" y="${cy + 26}" text-anchor="middle" font-size="10" font-weight="700" fill="#0b2233">${nivel}</text></g>`;
  return s + "</g>";
}

function dibujarAyuntamiento(nivel, noche) {
  const x = 3.7, y = 3.7, w = 1.6, d = 1.6;
  const piedra = { izq: "#efe3cc", der: "#d8c7a6", top: "#f8f1e3" };
  const techo = ["#c2410c", "#9a3412"];
  const luz = noche ? "#fde68a" : "#9cc3e6";
  const pisos = Math.min(4, 1 + Math.floor(nivel / 3));
  const h = 12 + pisos * 13;
  let s = `<g class="cd-lote${cdEdif === "ayuntamiento" ? " sel" : ""}" data-cat="ayuntamiento" role="button" tabindex="0" aria-label="Ayuntamiento">`;
  s += `<polygon points="${P(iso(x - 0.1, y - 0.1), iso(x + w + 0.1, y - 0.1), iso(x + w + 0.1, y + d + 0.1), iso(x - 0.1, y + d + 0.1))}" fill="#d6ccb9"/>`;
  s += prisma(x, y, w, d, h, 0, piedra) + ventanas(x, y, w, d, 0, pisos, luz);
  // escalinata y columnas
  s += prisma(x + 0.45, y + d - 0.05, 0.7, 0.3, 4, 0, { izq: "#e7dcc6", der: "#cdbd9c", top: "#f5eee0" });
  const cols = nivel >= 2 ? 6 : 4;
  for (let i = 1; i < cols; i++) {
    const [a1, b1] = iso(x + (i / cols) * w, y + d, 0), [, b2] = iso(x + (i / cols) * w, y + d, Math.min(h, 24));
    s += `<line x1="${a1}" y1="${b1}" x2="${a1}" y2="${b2}" stroke="#fff" stroke-width="2.6" opacity=".95"/>`;
  }
  s += piramide(x, y, w, d, h, 14, techo);
  let tope = h + 14;
  if (nivel >= 3) {
    // torre del reloj central que crece con el nivel
    const tx = x + 0.55, ty = y + 0.55, tw = 0.5, alto = 10 + 4 * Math.min(nivel, 9);
    s += prisma(tx, ty, tw, tw, alto, h, piedra);
    const [rx, ry] = iso(tx + tw / 2, ty + tw, h + alto - 7);
    s += `<ellipse cx="${rx}" cy="${ry}" rx="4.6" ry="4.4" fill="#fff" stroke="#9a3412" stroke-width="1.2"/><path d="M${rx} ${ry}v-3M${rx} ${ry}l2.2 1" stroke="#1f2937" stroke-width="1" stroke-linecap="round"/>`;
    if (nivel >= 6) {
      const [cx, cy] = iso(tx + tw / 2, ty + tw / 2, h + alto);
      s += `<ellipse cx="${cx}" cy="${cy}" rx="9" ry="4.5" fill="#b45309"/><path d="M${cx - 9} ${cy}a9 10 0 0 1 18 0z" fill="${nivel >= 10 ? "#f59e0b" : "#c2410c"}"/>`;
      tope = h + alto + 10;
    } else {
      s += piramide(tx, ty, tw, tw, h + alto, 10, techo);
      tope = h + alto + 10;
    }
  }
  const [ax, ay] = iso(x + w / 2, y + d / 2, tope);
  if (nivel >= 8) s += `<line x1="${ax}" y1="${ay}" x2="${ax}" y2="${ay - 14}" stroke="#475569" stroke-width="1.3"/><path d="M${ax} ${ay - 14}h11l-3 3 3 3h-11z" fill="#dc2626"/><path d="M${ax} ${ay - 11}h11" stroke="#fff" stroke-width="1.4"/>`;
  if ((juego.decor || {}).estrella) s += `<circle cx="${ax}" cy="${ay - 22}" r="12" fill="#fde68a" opacity="${noche ? ".55" : ".3"}"/><text x="${ax}" y="${ay - 17}" text-anchor="middle" font-size="15">⭐</text>`;
  const [cx, cy] = iso(x + w / 2, y + d / 2);
  s += `<g class="cd-letrero"><rect x="${cx - 19}" y="${cy + 10}" width="38" height="16" rx="8" fill="rgba(255,255,255,.95)" stroke="rgba(11,34,51,.12)"/>` +
    `<text x="${cx - 7}" y="${cy + 22}" text-anchor="middle" font-size="10">🏛️</text>` +
    `<text x="${cx + 8}" y="${cy + 22}" text-anchor="middle" font-size="10" font-weight="700" fill="#0b2233">${nivel}</text></g>`;
  return s + "</g>";
}

function pino(x, y, noche) {
  const [bx, by] = iso(x, y);
  let s = `<ellipse cx="${bx}" cy="${by}" rx="8" ry="3.5" fill="rgba(0,0,0,.14)"/><rect x="${bx - 1.8}" y="${by - 7}" width="3.6" height="7" fill="#7c4a24"/>`;
  [[26, 9], [19, 7.5], [12, 6]].forEach(([alto, ancho], i) => {
    s += `<polygon points="${bx - ancho - 2},${by - 5 - i * 7} ${bx + ancho + 2},${by - 5 - i * 7} ${bx},${by - alto - 4}" fill="${i % 2 ? "#15803d" : "#166534"}"/>`;
  });
  const luces = ["#f87171", "#facc15", "#60a5fa", "#f472b6", "#fde68a"];
  for (let i = 0; i < 7; i++) s += `<circle cx="${bx - 7 + (i * 5) % 14}" cy="${by - 8 - (i * 3.3)}" r="1.4" fill="${luces[i % 5]}"${noche ? ` opacity=".95"` : ""}/>`;
  return s + `<text x="${bx}" y="${by - 27}" text-anchor="middle" font-size="9">⭐</text>`;
}

function svgCiudad() {
  const noche = juego.hora >= 19 || juego.hora < 6;
  let s = `<svg class="cd-svg" viewBox="0 14 456 346" role="img" aria-label="Tu ciudad: los edificios crecen con tu XP">`;
  // isla
  s += `<polygon points="${P(iso(0, 9), iso(9, 9), iso(9, 9, -12), iso(0, 9, -12))}" fill="#8a6a44"/>` +
    `<polygon points="${P(iso(9, 0), iso(9, 9), iso(9, 9, -12), iso(9, 0, -12))}" fill="#6f5436"/>` +
    `<polygon points="${P(iso(0, 0), iso(9, 0), iso(9, 9), iso(0, 9))}" fill="${noche ? suelo().noche : suelo().dia}"/>`;
  const sc = suelo();
  if (sc.borde) s += `<polygon points="${P(iso(0, 9), iso(9, 9), iso(9, 8.6), iso(0, 8.6))}" fill="${sc.borde}" opacity=".8"/><polygon points="${P(iso(9, 0), iso(9, 9), iso(8.6, 9), iso(8.6, 0))}" fill="${sc.borde}" opacity=".8"/>`;
  if (sc.puntos) for (let k = 0; k < 46; k++) {
    const [px, py] = iso((k * 2.37) % 9, (k * 4.13) % 9);
    s += `<circle cx="${px}" cy="${py}" r="${k % 3 ? 1.1 : 1.6}" fill="${sc.puntos[k % sc.puntos.length]}" opacity=".85"/>`;
  }
  // calles
  s += `<polygon points="${P(iso(4, 0), iso(5, 0), iso(5, 9), iso(4, 9))}" fill="${noche ? "#4b5563" : "#9ca3af"}"/>` +
    `<polygon points="${P(iso(0, 4), iso(9, 4), iso(9, 5), iso(0, 5))}" fill="${noche ? "#4b5563" : "#9ca3af"}"/>` +
    `<line x1="${iso(4.5, 0)[0]}" y1="${iso(4.5, 0)[1]}" x2="${iso(4.5, 9)[0]}" y2="${iso(4.5, 9)[1]}" stroke="#f8fafc" stroke-dasharray="6 6" stroke-width="1.2" opacity=".7"/>` +
    `<line x1="${iso(0, 4.5)[0]}" y1="${iso(0, 4.5)[1]}" x2="${iso(9, 4.5)[0]}" y2="${iso(9, 4.5)[1]}" stroke="#f8fafc" stroke-dasharray="6 6" stroke-width="1.2" opacity=".7"/>`;
  // plaza
  s += `<polygon points="${P(iso(3, 3), iso(6, 3), iso(6, 6), iso(3, 6))}" fill="${noche ? "#9ca3af" : "#e7e1d6"}" stroke="#cbbfa9"/>`;
  // objetos ordenados de atrás hacia adelante
  const objetos = [];
  for (const b of juego.edificios) {
    const L = LOTES[b.cat];
    objetos.push([L.x + L.y + L.w + L.d, dibujarEdificio(b.cat, b.nivel, noche)]);
  }
  objetos.push([3.7 + 3.7 + 1.6 + 1.6, dibujarAyuntamiento(juego.ayuntamiento ? juego.ayuntamiento.nivel : 1, noche)]);
  const editando = !!cdDiseno, selObj = cdDiseno && cdDiseno.sel;
  if (editando) {
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
      if (!celdaLibre(i, j)) continue;
      s += `<polygon class="cd-celda${selObj ? " activa" : ""}" data-celda="${i + 0.5},${j + 0.5}" points="${P(iso(i + 0.06, j + 0.06), iso(i + 0.94, j + 0.06), iso(i + 0.94, j + 0.94), iso(i + 0.06, j + 0.94))}"/>`;
    }
  }
  for (const item of Object.keys(DIBUJO)) {
    posiciones(item).forEach((pos, k) => {
      if (!pos) return;
      const [x, y] = pos, dib = DIBUJO[item](x, y, noche);
      const esSel = selObj && selObj.item === item && selObj.i === k;
      objetos.push([x + y, editando ? `<g class="cd-obj${esSel ? " sel" : ""}" data-obj="${item}:${k}">${esSel ? `<ellipse cx="${iso(x, y)[0]}" cy="${iso(x, y)[1]}" rx="15" ry="7.5" fill="none" stroke="#facc15" stroke-width="2.5"/>` : ""}${dib}</g>` : dib]);
    });
  }
  objetos.sort((a, b) => a[0] - b[0]).forEach(([, o]) => { s += o; });
  return s + "</svg>";
}

const ORI_BASE = `<svg class="cd-ori-svg" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="g-ori" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#0d9488"/></linearGradient></defs>
<ellipse cx="32" cy="60" rx="15" ry="3" fill="rgba(0,0,0,.14)"/><path d="M32 13q4-9 13-8q-2 8-13 9z" fill="#22c55e"/><circle cx="32" cy="35" r="22" fill="url(#g-ori)"/>
<circle cx="24" cy="32" r="7" fill="#fff"/><circle cx="40" cy="32" r="7" fill="#fff"/><circle cx="25.5" cy="33" r="3.6" fill="#0b2233"/><circle cx="41.5" cy="33" r="3.6" fill="#0b2233"/>
<circle cx="26.5" cy="31.6" r="1.2" fill="#fff"/><circle cx="42.5" cy="31.6" r="1.2" fill="#fff"/><path d="M27 43q5 4 10 0" stroke="#0b2233" stroke-width="2.4" fill="none" stroke-linecap="round"/>
<circle cx="17" cy="40" r="3" fill="#fda4af" opacity=".7"/><circle cx="47" cy="40" r="3" fill="#fda4af" opacity=".7"/>@@EXTRA@@</svg>`;
// Accesorios según la etapa: explorador (sombrero), guardián (escudo), leyenda (corona)
const ORI_EXTRA = [
  "",
  `<path d="M14 20q18-9 36 0l-3 4q-15-6-30 0z" fill="#a16207"/><rect x="21" y="11" width="22" height="9" rx="4" fill="#ca8a04"/><rect x="21" y="16" width="22" height="3" fill="#7c2d12"/>`,
  `<path d="M14 20q18-9 36 0l-3 4q-15-6-30 0z" fill="#a16207"/><rect x="21" y="11" width="22" height="9" rx="4" fill="#ca8a04"/><rect x="21" y="16" width="22" height="3" fill="#7c2d12"/>` +
    `<path d="M45 44l8-3 8 3v6q0 6-8 9q-8-3-8-9z" fill="#0ea5e9" stroke="#fff" stroke-width="1.5"/><path d="M53 45v12" stroke="#fff" stroke-width="1.5"/>`,
  `<path d="M19 17l5 6 8-10 8 10 5-6-2 9H21z" fill="#facc15" stroke="#ca8a04" stroke-width="1.2"/><circle cx="32" cy="14" r="2" fill="#f43f5e"/>` +
    `<path d="M45 44l8-3 8 3v6q0 6-8 9q-8-3-8-9z" fill="#0ea5e9" stroke="#fff" stroke-width="1.5"/><path d="M53 45v12" stroke="#fff" stroke-width="1.5"/>`,
];
const oriSvg = () => ORI_BASE.replace("@@EXTRA@@", ORI_EXTRA[(juego && juego.mascota_etapa) ? juego.mascota_etapa.indice : 0] || "");

function vistaMapa() {
  const noche = juego.hora >= 19 || juego.hora < 6;
  const sel = cdEdif && juego.edificios.find((b) => b.cat === cdEdif);
  let detalle = "";
  if (cdEdif === "ayuntamiento" && juego.ayuntamiento) {
    const a = juego.ayuntamiento;
    detalle = `<div class="cd-detalle"><strong>🏛️ Ayuntamiento · nivel ${a.nivel}</strong>
      <span>El corazón de tu ciudad: crece con tu nivel general (todo lo que haces suma). ${a.siguiente ? `Sube al nivel ${a.nivel + 1} cuando llegues al nivel ${a.siguiente}.` : "¡Nivel máximo!"}</span></div>`;
  }
  if (sel) {
    const falta = sel.hasta ? sel.hasta - sel.xp : 0;
    detalle = `<div class="cd-detalle"><strong>${sel.icono} ${esc(sel.edificio)} · nivel ${sel.nivel}</strong>
      <span>${sel.hasta ? `Le faltan ${falta} XP de ${esc(sel.corto)} para el nivel ${sel.nivel + 1}.` : "¡Nivel máximo!"} Crece con tus hábitos y misiones de ${esc(sel.nombre.toLowerCase())}${sel.cat === "aprendizaje" ? ", los bloques de estudio y «Aprende hoy»" : sel.cat === "disciplina" ? ", las tareas completadas y los bloques de enfoque" : ""}.</span></div>`;
  }
  const edificios = juego.edificios.map((b) => {
    const pct = b.hasta ? Math.round(100 * (b.xp - b.desde) / (b.hasta - b.desde)) : 100;
    return `<button class="card cd-edif${cdEdif === b.cat ? " sel" : ""}" data-acc="edif" data-cat="${b.cat}">
      <span class="cd-edif-ico">${b.icono}</span>
      <span class="cd-edif-txt"><strong>${esc(b.edificio)}</strong><small>${b.nivel ? "Nivel " + b.nivel : "En obra"} · ${esc(b.corto)}</small>
      <span class="cd-barra fina"><i style="width:${pct}%"></i></span></span></button>`;
  }).join("");
  if (cdDiseno) return `<div class="card cd-mapa cd-mapa-editor${noche ? " noche" : ""}">${svgCiudad()}</div>${panelEditor()}`;
  const nombreC = (juego.personal || {}).nombre;
  return `<div class="card cd-mapa${noche ? " noche" : ""}">
      ${nombreC ? `<strong class="cd-ciudad-nombre">🏙️ ${esc(nombreC)}</strong>` : ""}<div class="cd-mapa-top"><span></span>
        <button class="btn chico" data-acc="disenar">🎨 Personalizar<span class="cd-solo-pc"> mi ciudad</span></button></div>
      ${svgCiudad()}
      <div class="cd-ori">${oriSvg()}<p><b class="cd-ori-nombre">${esc(juego.mascota_nombre || "Ori")} · ${esc((juego.mascota_etapa || {}).nombre || "")}</b>${esc(juego.mascota)}
        <button class="cd-ori-edit" data-acc="nombre-ori" title="Cambiar el nombre de tu compañero" aria-label="Cambiar el nombre de tu compañero">✏️</button></p></div>${detalle}</div>
    ${tarjetaTemaMini()}
    ${tarjetaDiario()}
    ${tarjetaAdviento()}
    <div class="cd-edificios">${edificios}</div>
    <p class="cd-nota">Cada hábito, misión, tarea completada o bloque de estudio da XP a su categoría y hace crecer su edificio. Con las monedas decoras la ciudad en la tienda.</p>`;
}

function panelEditor() {
  const d = cdDiseno, sel = d.sel;
  const chips = Object.keys(DIBUJO).filter((it) => cuantos(it) > 0).map((it) =>
    posiciones(it).map((pos, k) => `<button class="cd-ed-obj${sel && sel.item === it && sel.i === k ? " on" : ""}${pos ? "" : " bodega"}" data-acc="ed-sel" data-id="${it}:${k}" title="${esc(NOMBRE_OBJ[it])}">${ICONO_OBJ[it]}<small>${k + 1}</small></button>`).join("")).join("");
  let accSel = "";
  if (sel) {
    const pos = posiciones(sel.item)[sel.i];
    accSel = `<div class="cd-ed-sel"><b>${ICONO_OBJ[sel.item]} ${esc(NOMBRE_OBJ[sel.item])} ${sel.i + 1}</b>
      <span>${pos ? "Toca un cuadro libre del mapa para moverlo aquí." : "Está guardado en la bodega."}</span>
      ${pos ? `<button class="btn chico sec" data-acc="ed-bodega">📦 Guardar en bodega</button>` : `<button class="btn chico" data-acc="ed-sacar">Sacar a la ciudad</button>`}</div>`;
  }
  const cat = (juego.personal || {}).catalogo_suelos || {}, tengo = (juego.personal || {}).suelos || ["pasto"];
  const suelos = Object.entries(cat).map(([k, v]) => {
    const libre = k === "pasto" || tengo.includes(k);
    return libre ? `<button class="cd-ed-suelo${d.suelo === k ? " on" : ""}" data-acc="ed-suelo" data-id="${k}">${v.icono} ${esc(v.nombre)}</button>`
      : `<button class="cd-ed-suelo bloq" data-acc="ed-comprar-suelo" data-id="${k}"${juego.monedas < v.costo ? " disabled" : ""}>🔒 ${v.icono} ${esc(v.nombre)} · ${v.costo} 🪙</button>`;
  }).join("");
  const techos = juego.edificios.map((b) => {
    const actual = (d.techos || {})[b.cat];
    return `<div class="cd-ed-techo"><span>${b.icono} ${esc(b.edificio)}</span><div class="cd-ed-colores">
      <button class="cd-color orig${actual ? "" : " on"}" data-acc="ed-techo" data-cat="${b.cat}" data-id="" style="--c:${ESTILO[b.cat].techo[0]}" title="Color original" aria-label="Color original">↺</button>
      ${COLORES_TECHO.map((c) => `<button class="cd-color${actual === c ? " on" : ""}" data-acc="ed-techo" data-cat="${b.cat}" data-id="${c}" style="--c:${c}" aria-label="Color ${c}"></button>`).join("")}</div></div>`;
  }).join("");
  return `<div class="card cd-editor">
    <div class="card-head"><h2>🎨 Diseña tu ciudad</h2></div>
    <p class="cd-ed-ayuda">1) Toca un objeto (en el mapa o aquí abajo). 2) Toca un cuadro libre del mapa para moverlo. Los que no quieras ver, guárdalos en la bodega.</p>
    <h3>Tus objetos</h3>
    <div class="cd-ed-objs">${chips || `<p class="vacio">Aún no tienes objetos. Cómpralos en la Tienda.</p>`}</div>
    ${accSel}
    <h3>Suelo</h3><div class="cd-ed-suelos">${suelos}</div>
    <h3>Color de los techos</h3>${techos}
    <h3>Nombre de tu ciudad</h3>
    <input class="cd-ed-nombre" type="text" maxlength="24" placeholder="Ej.: Ciudad Paulo" value="${esc(d.nombre || "")}" aria-label="Nombre de tu ciudad">
    <div class="cd-ed-botones">
      <button class="btn" data-acc="ed-guardar">💾 Guardar mi diseño</button>
      <button class="btn sec" data-acc="ed-cancelar">Cancelar</button>
      <button class="btn chico sec cd-ed-reset" data-acc="ed-reset">Volver al diseño original</button>
    </div></div>`;
}

function tarjetaTemaMini() {
  const t = juego.tema;
  if (!t) return "";
  const pct = Math.round(100 * t.hechas / t.misiones.length);
  return `<button class="card cd-tema-mini" data-acc="ir" data-t="misiones">
    <span class="cd-tema-ico">${t.icono}</span>
    <span class="cd-tema-txt"><small>Semana temática</small><strong>${esc(t.nombre)}</strong>
      <span class="cd-barra fina"><i style="width:${pct}%"></i></span>
      <small>${t.completa ? `¡Completa! Ganaste la ${esc(t.estatua)}` : `${t.hechas} de ${t.misiones.length} misiones · premio: ${esc(t.estatua)}`}</small></span>
    <span class="cd-tema-ir">›</span></button>`;
}

function tarjetaDiario() {
  const hoy = juego.diario_hoy;
  const nombre = esc(juego.mascota_nombre || "Ori");
  if (hoy && !cdDiarioEditar) {
    return `<div class="card cd-diario hecho"><span class="cd-diario-cara">${juego.animos[hoy.animo]}</span>
      <div><small>Tu diario de hoy</small><p>${hoy.texto ? esc(hoy.texto) : "Sin nota. ¡Igual cuenta!"}</p></div>
      <button class="chip" data-acc="diario-editar">Editar</button></div>`;
  }
  const caras = Object.entries(juego.animos).map(([n, c]) =>
    `<button type="button" class="cd-cara${String(cdAnimo || (hoy && hoy.animo)) === n ? " on" : ""}" data-acc="animo" data-n="${n}" aria-label="Ánimo ${n} de 5">${c}</button>`).join("");
  return `<form class="card cd-diario" data-form="diario">
    <div class="cd-diario-cab"><strong>¿Cómo te fue hoy?</strong><small>${nombre} lo guarda solo para ti · +6 XP la primera vez del día</small></div>
    <div class="cd-caras" role="group" aria-label="Tu ánimo">${caras}</div>
    <textarea name="texto" maxlength="500" rows="2" placeholder="Una frase sobre tu día (opcional)">${hoy ? esc(hoy.texto) : ""}</textarea>
    <div class="cd-diario-pie"><button class="btn chico" type="submit">Guardar</button>${hoy ? `<button class="chip" type="button" data-acc="diario-cancelar">Cancelar</button>` : ""}</div>
  </form>`;
}

function tarjetaAdviento() {
  const a = juego.adviento;
  if (!a) return "";
  const celdas = [];
  for (let n = 1; n <= 24; n++) {
    const abierta = a.abiertas.includes(n), esp = a.especiales[n];
    const puede = !abierta && n <= a.hoy;
    celdas.push(`<button class="cd-ventana${abierta ? " abierta" : puede ? " lista" : ""}${esp ? " especial" : ""}" data-acc="adviento" data-n="${n}"
      ${puede ? "" : "disabled"} title="${esp ? esc(esp.nombre) : "Ventana " + n}" aria-label="Ventana ${n}${abierta ? ", abierta" : ""}">
      ${abierta ? (esp ? esp.icono : "✓") : `<b>${n}</b>${esp ? `<i>${esp.icono}</i>` : ""}`}</button>`);
  }
  const pendientes = Array.from({ length: Math.min(24, a.hoy) }, (_, i) => i + 1).filter((n) => !a.abiertas.includes(n)).length;
  return `<div class="card cd-adviento"><div class="card-head"><h2>🎄 Calendario de adviento</h2>
      <span class="sub">${a.abiertas.length}/24 · ${pendientes ? `${pendientes} por abrir` : "al día"}</span></div>
    <p class="cd-adv-txt">Abre una ventana cada día de diciembre: +10 monedas. Las ventanas 6, 12, 18 y 24 traen adornos para tu ciudad.</p>
    <div class="cd-ventanas">${celdas.join("")}</div></div>`;
}

// ---------------------------------------------------------------- hábitos

function selectCategorias(valor) {
  return Object.entries(juego.categorias).map(([k, c]) => `<option value="${k}"${k === valor ? " selected" : ""}>${c.icono} ${esc(c.nombre)}</option>`).join("");
}
function selectDificultad(valor, mision) {
  const xp = mision ? { facil: 15, media: 25, dificil: 40 } : null;
  return Object.entries(juego.dificultades).map(([k, d]) => `<option value="${k}"${k === valor ? " selected" : ""}>${d.nombre} · +${xp ? xp[k] : d.xp} XP</option>`).join("");
}

function tarjetaHabito(h) {
  const hecho = h.hecho_hoy;
  const c = juego.categorias[h.categoria];
  const semana = h.semana.map((d, i) => `<i class="d-${d.estado}" title="${d.fecha}">${CD_LETRAS[(new Date(d.fecha + "T12:00").getDay() + 6) % 7]}</i>`).join("");
  const ayer = h.semana[5];
  const puedeAyer = !h.hecho_ayer && !h.archivado && (ayer.estado === "fallo" || (h.frecuencia.tipo === "semana" && ayer.estado === "libre"));
  const semanal = h.frecuencia.tipo === "semana" ? ` · ${h.semana_hechos}/${h.semana_pide ?? h.frecuencia.veces} esta semana` : "";
  const neg = h.tipo === "negativo";
  const pctMeta = h.meta ? Math.min(100, Math.round(100 * h.cantidad_hoy / h.meta)) : 0;
  const meta = h.meta && !h.archivado ? `<div class="cd-meta">
      <button class="cd-meta-btn" data-acc="cant" data-id="${h.id}" data-n="-1" aria-label="Restar 1">−</button>
      <div class="cd-meta-txt"><b>${h.cantidad_hoy}</b> / ${h.meta} ${esc(h.unidad || "")}<span class="cd-barra fina"><i style="width:${pctMeta}%"></i></span></div>
      <button class="cd-meta-btn" data-acc="cant" data-id="${h.id}" data-n="1" aria-label="Sumar 1">+1</button>
      ${h.meta >= 10 ? `<button class="cd-meta-btn" data-acc="cant" data-id="${h.id}" data-n="${h.meta >= 50 ? 10 : 5}">+${h.meta >= 50 ? 10 : 5}</button>` : ""}
    </div>` : "";
  return `<div class="card cd-h${hecho ? " hecho" : ""}${h.archivado ? " archivado" : ""}${neg ? " negativo" : ""}${h.recaida_hoy ? " recaida" : ""}">
    <button class="cd-check ${hecho || ""}" data-acc="marcar" data-id="${h.id}" title="${hecho ? "Desmarcar" : neg ? "Hoy lo evité" : "Marcar como hecho"}" aria-label="${hecho ? "Desmarcar" : neg ? "Hoy evité" : "Marcar"} ${esc(h.nombre)}"${h.archivado || h.recaida_hoy ? " disabled" : ""}>${hecho ? ico("check") : h.recaida_hoy ? "✕" : ""}</button>
    <div class="cd-h-cuerpo">
      <div class="cd-h-tit">${neg ? `<span class="cd-tag dejar">Dejar</span>` : ""}<strong>${esc(h.nombre)}</strong>${h.racha > 0 ? `<span class="cd-racha">🔥 ${h.racha}</span>` : ""}${hecho === "minimo" ? `<span class="cd-tag">mínimo</span>` : ""}</div>
      <div class="cd-h-meta">${c.icono} ${esc(c.corto)} · +${h.xp} XP · +${h.monedas} 🪙 · ${esc(h.frecuencia_txt)}${semanal}</div>
      ${h.cuando ? `<div class="cd-h-cuando">⏰ ${esc(h.cuando)}</div>` : ""}
      ${meta}
      ${h.recaida_hoy ? `<div class="cd-aviso recaida">Hoy caíste. No pasa nada: mañana empiezas de nuevo. <button class="chip" data-acc="recaida-x" data-id="${h.id}">Fue un error</button></div>` : ""}
      ${neg && !hecho && !h.recaida_hoy && !h.archivado ? `<div class="cd-h-neg">Toca el círculo cuando termines el día sin caer.</div>` : ""}
      ${h.descanso_hoy ? `<div class="cd-aviso descanso">😴 Hoy es tu día de descanso: esta racha no se rompe.</div>` : ""}
      ${h.racha_salvable && !hecho ? `<div class="cd-aviso">🛡️ Márcalo hoy y un escudo salva tu racha de ${h.racha_salvable}.</div>` : ""}
      <div class="cd-h-acc">
        ${neg && !h.recaida_hoy && !h.archivado ? `<button class="chip peligro" data-acc="recaida" data-id="${h.id}">Caí hoy</button>` : ""}
        ${!hecho && h.minimo && !h.archivado && !neg ? `<button class="chip" data-acc="minimo" data-id="${h.id}">Solo el mínimo: ${esc(h.minimo)}</button>` : ""}
        ${puedeAyer ? `<button class="chip" data-acc="ayer" data-id="${h.id}">Lo hice ayer</button>` : ""}
        <details class="cd-mas"><summary class="chip" aria-label="Más opciones">···</summary><div>
          ${h.archivado ? "" : `<button class="chip" data-acc="editar" data-id="${h.id}">Editar</button>`}
          <button class="chip" data-acc="archivar" data-id="${h.id}">${h.archivado ? "Reactivar" : "Archivar"}</button>
          <button class="chip peligro" data-acc="borrar-h" data-id="${h.id}">Borrar</button></div></details>
      </div>
    </div>
    <div class="cd-h-lado">
      <div class="cd-semana" aria-label="Últimos 7 días">${semana}</div>
      <div class="cd-fuerza" style="--p:${h.fuerza}" title="Fuerza del hábito: sube con la constancia y baja de a poco si fallas"><b>${h.fuerza}%</b><small>fuerza</small></div>
    </div>
  </div>`;
}

function vistaHabitos() {
  const activos = juego.habitos.filter((h) => !h.archivado);
  const lista = juego.habitos.filter((h) => cdFiltroH === "archivados" ? h.archivado
    : !h.archivado && (cdFiltroH === "todos" || h.toca_hoy || h.hecho_hoy));
  const hechos = activos.filter((h) => h.hecho_hoy).length, tocan = activos.filter((h) => h.toca_hoy || h.hecho_hoy).length;
  const ed = cdEditar && juego.habitos.find((x) => x.id === cdEditar);
  const fr = ed ? ed.frecuencia : { tipo: "diario" };
  const dias = CD_DIAS.map((d, i) => `<label class="cd-dia"><input type="checkbox" name="dias" value="${d}"${fr.tipo === "dias" && fr.dias.includes(i) ? " checked" : ""}><span>${CD_LETRAS[i]}</span></label>`).join("");
  const opt = (v, t) => `<option value="${v}"${fr.tipo === v ? " selected" : ""}>${t}</option>`;
  let vacio = "";
  if (!lista.length) {
    vacio = cdFiltroH === "archivados" ? `<p class="vacio">No tienes hábitos archivados.</p>`
      : activos.length ? `<p class="vacio">Hoy no te toca ningún hábito. Mira «Todos» o las misiones del día.</p>`
        : `<div class="card cd-vacio">${oriSvg()}<div><strong>Empieza con uno pequeño</strong><p>Crea tu primer hábito aquí o pídeselo a Claude en tu chat de Orga: «créame el hábito leer 10 páginas después de cenar».</p></div></div>`;
  }
  return `<div class="cd-barra-sup">
      <div class="filtros" role="group" aria-label="Filtrar hábitos">
        <button class="chip${cdFiltroH === "hoy" ? " on" : ""}" data-acc="filtro-h" data-f="hoy">Para hoy${tocan ? ` · ${hechos}/${tocan}` : ""}</button>
        <button class="chip${cdFiltroH === "todos" ? " on" : ""}" data-acc="filtro-h" data-f="todos">Todos</button>
        <button class="chip${cdFiltroH === "archivados" ? " on" : ""}" data-acc="filtro-h" data-f="archivados">Archivados</button>
      </div>
    </div>
    ${tarjetaDescansos()}
    <details class="card cd-form${ed ? " editando" : ""}"${activos.length && !ed ? "" : " open"}><summary>${ico(ed ? "check" : "mas")}${ed ? `Editar «${esc(ed.nombre)}»` : "Nuevo hábito"}</summary>
      <form data-form="habito">
        ${ed ? `<input type="hidden" name="id" value="${ed.id}">` : ""}
        <label>Nombre<input type="text" name="nombre" maxlength="80" placeholder="Ej.: Estudiar 25 minutos" required value="${ed ? esc(ed.nombre) : ""}"></label>
        <div class="cd-fila">
          <label>Categoría<select name="categoria">${selectCategorias(ed ? ed.categoria : "aprendizaje")}</select></label>
          <label>Dificultad<select name="dificultad">${selectDificultad(ed ? ed.dificultad : "media")}</select></label>
        </div>
        <div class="cd-fila">
          <label>¿Qué quieres?<select name="clase"><option value="positivo"${ed && ed.tipo === "negativo" ? "" : " selected"}>Construir un hábito</option><option value="negativo"${ed && ed.tipo === "negativo" ? " selected" : ""}>Dejar algo (ej. no fumar)</option></select></label>
          <label data-meta>¿Cómo lo mides?<select name="mide"><option value="sino"${ed && ed.meta ? "" : " selected"}>Hecho / no hecho</option><option value="cantidad"${ed && ed.meta ? " selected" : ""}>Con una cantidad</option></select></label>
        </div>
        <div class="cd-fila" data-cantidad${ed && ed.meta ? "" : " hidden"}>
          <label>Meta diaria<input type="number" name="meta" min="2" max="100000" value="${ed && ed.meta ? ed.meta : 20}"></label>
          <label>Unidad<input type="text" name="unidad" maxlength="20" placeholder="páginas, vasos, km…" value="${ed ? esc(ed.unidad || "") : ""}"></label>
        </div>
        <label>¿Cada cuánto?<select name="tipo">${opt("diario", "Cada día")}${opt("dias", "Algunos días")}${opt("semana", "Unas veces por semana")}</select></label>
        <div class="cd-dias" data-ver="dias"${fr.tipo === "dias" ? "" : " hidden"}>${dias}</div>
        <label data-ver="semana"${fr.tipo === "semana" ? "" : " hidden"}>Veces por semana<input type="number" name="veces" min="1" max="6" value="${fr.veces || 3}"></label>
        <label>¿Cuándo lo harás? <small>Un momento concreto ayuda mucho a cumplirlo</small><input type="text" name="cuando" maxlength="120" placeholder="Después de almorzar · 7:00 pm" value="${ed ? esc(ed.cuando) : ""}"></label>
        <label>Versión mínima para días difíciles <small>Cuenta para la racha con la mitad del premio</small><input type="text" name="minimo" maxlength="80" placeholder="Solo 5 minutos" value="${ed ? esc(ed.minimo) : ""}"></label>
        <div class="cd-form-pie"><button class="btn" type="submit">${ico(ed ? "check" : "mas")}${ed ? "Guardar cambios" : "Crear hábito"}</button>
          ${ed ? `<button class="chip" type="button" data-acc="cancelar-ed">Cancelar</button>` : ""}</div>
      </form>
    </details>
    ${ed ? "" : tarjetaIdeas(activos.length)}
    <div class="cd-lista">${lista.map(tarjetaHabito).join("")}${vacio}</div>`;
}

function tarjetaDescansos() {
  const prox = juego.descansos || [];
  const hoyIso = juego.hoy;
  const manana = new Date(hoyIso + "T12:00"); manana.setDate(manana.getDate() + 1);
  const mIso = manana.toISOString().slice(0, 10);
  const chips = prox.map((f) => `<span class="cd-desc-chip">😴 ${f === hoyIso ? "Hoy" : f === mIso ? "Mañana" : esc(fechaCorta(f))}
    <button data-acc="quitar-desc" data-f="${f}" aria-label="Quitar descanso" title="Quitar">×</button></span>`).join("");
  return `<div class="card cd-descansos"><div class="cd-desc-txt"><strong>😴 ¿Un día que no podrás?</strong>
      <small>Avísalo antes y ese día no se rompe ninguna racha. Máximo ${juego.max_descansos} por semana.</small></div>
    <div class="cd-desc-acc">${prox.includes(hoyIso) ? "" : `<button class="chip" data-acc="descanso" data-f="hoy">Hoy</button>`}
      ${prox.includes(mIso) ? "" : `<button class="chip" data-acc="descanso" data-f="${mIso}">Mañana</button>`}
      <input type="date" class="cd-desc-fecha" min="${hoyIso}" aria-label="Otro día de descanso"><button class="chip" data-acc="descanso-fecha">Avisar</button></div>
    ${chips ? `<div class="cd-desc-lista">${chips}</div>` : ""}</div>`;
}

function tarjetaIdeas(hayHabitos) {
  const ideas = (juego.ideas || []).map((x, i) => ({ ...x, i })).filter((x) => !x.ya);
  if (!ideas.length) return "";
  const grupos = Object.keys(juego.categorias).map((k) => {
    const lista = ideas.filter((x) => x.categoria === k);
    if (!lista.length) return "";
    return `<div class="cd-ideas-grupo"><small>${juego.categorias[k].icono} ${esc(juego.categorias[k].corto)}</small>
      ${lista.map((x) => `<button class="cd-idea" data-acc="idea" data-i="${x.i}"><strong>${esc(x.nombre)}</strong><small>⏰ ${esc(x.cuando)} · mínimo: ${esc(x.minimo)}</small><span>+</span></button>`).join("")}</div>`;
  }).join("");
  return `<details class="card cd-form cd-ideas"${hayHabitos ? "" : " open"}><summary>💡 Ideas para empezar <small>agrega con un toque</small></summary>
    <div class="cd-ideas-cuerpo">${grupos}</div></details>`;
}

// ---------------------------------------------------------------- misiones

function tarjetaMision(m) {
  const c = juego.categorias[m.categoria];
  const hecha = m.hecha;
  return `<div class="card cd-m${hecha ? " hecha" : ""}">
    <div class="cd-m-cab"><span class="cd-m-ico">${c.icono}</span><small>${esc(c.corto)} · ${juego.dificultades[m.dificultad].nombre}${m.fecha ? ` · para el ${esc(fechaCorta(m.fecha))}` : ""}</small>
      ${!m.sugerida && !m.tema ? `<button class="icon-btn cd-x" data-acc="borrar-m" data-id="${m.id}" title="Borrar misión" aria-label="Borrar misión">${ico("x")}</button>` : ""}</div>
    <strong>${esc(m.titulo)}</strong>
    ${m.descripcion ? `<p>${esc(m.descripcion)}</p>` : ""}
    <div class="cd-m-pie"><span class="cd-tag">+${m.xp} XP</span><span class="cd-tag">+${m.monedas} 🪙</span>
      ${hecha ? `<span class="cd-ok">${ico("check")}Hecha</span>` : `<button class="btn chico verde" data-acc="mision" data-id="${m.id}">Marcar como hecha</button>`}</div>
  </div>`;
}

function fechaCorta(f) {
  const d = new Date(f + "T12:00");
  return d.toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" });
}

function vistaMisiones() {
  const pend = juego.misiones.propias.filter((m) => !m.hecha), hechas = juego.misiones.propias.filter((m) => m.hecha);
  const t = juego.tema;
  const pct = t ? Math.round(100 * t.hechas / t.misiones.length) : 0;
  const tema = t ? `<div class="card cd-tema${t.completa ? " completa" : ""}">
      <div class="cd-tema-cab"><span class="cd-tema-ico">${t.icono}</span><div><small>Semana temática · ${t.quedan_dias ? `quedan ${t.quedan_dias} día${t.quedan_dias === 1 ? "" : "s"}` : "último día"}</small>
        <h2>${esc(t.nombre)}</h2><p>${esc(t.completa ? t.cierre : t.intro)}</p></div></div>
      <div class="cd-tema-prog"><span class="cd-barra"><i style="width:${pct}%"></i></span><b>${t.hechas}/${t.misiones.length}</b></div>
      <div class="cd-tema-premio">🗽 Premio: <b>${esc(t.estatua)}</b> + 60 🪙 ${t.completa ? "· ¡ganado!" : "si haces las 5 antes del domingo"}</div>
    </div>
    <div class="cd-misiones">${t.misiones.map(tarjetaMision).join("")}</div>` : "";
  return `${tema}
    <h2 class="cd-h2">Misiones del día <small>cambian cada día</small></h2>
    <div class="cd-misiones">${juego.misiones.sugeridas.map(tarjetaMision).join("")}</div>
    <h2 class="cd-h2">Tus misiones <small>retos de una sola vez</small></h2>
    <details class="card cd-form"><summary>${ico("mas")}Nueva misión</summary>
      <form data-form="mision">
        <label>Misión<input type="text" name="titulo" maxlength="120" placeholder="Ej.: Terminar el ensayo de PEPAL" required></label>
        <div class="cd-fila">
          <label>Categoría<select name="categoria">${selectCategorias("disciplina")}</select></label>
          <label>Dificultad<select name="dificultad">${selectDificultad("media", true)}</select></label>
        </div>
        <label>Para cuándo <small>(opcional)</small><input type="date" name="fecha"></label>
        <button class="btn" type="submit">${ico("mas")}Crear misión</button>
      </form>
    </details>
    <div class="cd-misiones">${pend.map(tarjetaMision).join("") || `<p class="vacio">No tienes misiones propias pendientes. Puedes pedirle a Claude: «créame la misión terminar el informe para el viernes».</p>`}</div>
    ${hechas.length ? `<h2 class="cd-h2">Hechas esta semana</h2><div class="cd-misiones">${hechas.map(tarjetaMision).join("")}</div>` : ""}`;
}

// ---------------------------------------------------------------- logros y rachas

function vistaLogros() {
  const c = juego.contadores || {};
  const fechas = Object.keys(juego.actividad);
  const offset = (new Date(fechas[0] + "T12:00").getDay() + 6) % 7;
  const nivelCalor = (xp) => xp <= 0 ? 0 : xp <= 20 ? 1 : xp <= 50 ? 2 : xp <= 100 ? 3 : 4;
  const celdas = Array(offset).fill(`<i class="vacia"></i>`).concat(fechas.map((f) =>
    `<i class="c${nivelCalor(juego.actividad[f])}" title="${f}: ${juego.actividad[f]} XP"></i>`)).join("");
  const horas = Math.round((c.minutos_estudio || 0) / 6) / 10;
  const logros = juego.logros.map((l) => {
    const pct = Math.round(100 * l.avance / l.meta);
    return `<div class="card cd-logro${l.fecha ? " ok" : ""}"><span class="cd-logro-ico">${l.icono}</span>
      <div><strong>${esc(l.nombre)}</strong><small>${esc(l.desc)}</small>
      ${l.fecha ? `<small class="cd-logro-fecha">Desbloqueado el ${esc(fechaCorta(l.fecha))} · +${l.monedas} 🪙</small>`
        : `<span class="cd-barra fina"><i style="width:${pct}%"></i></span><small>${l.avance} / ${l.meta} · +${l.monedas} 🪙</small>`}</div></div>`;
  }).join("");
  const hist = juego.historial.map((h) => `<li><span>${esc(h.motivo)}</span><b>+${h.xp} XP · +${h.monedas} 🪙</b></li>`).join("");
  return `<div class="cd-resumen">
      <div class="card"><b>${juego.mejor_racha}</b><small>mejor racha</small></div>
      <div class="card"><b>${juego.dias_activos}</b><small>días activos seguidos</small></div>
      <div class="card"><b>${c.habitos || 0}</b><small>hábitos marcados</small></div>
      <div class="card"><b>${horas}</b><small>horas de estudio</small></div>
    </div>
    <div class="card"><div class="card-head"><h2>Tus últimas 12 semanas</h2><span class="sub">XP por día</span></div>
      <div class="cd-calor">${celdas}</div>
      <div class="cd-leyenda">Menos <i class="c0"></i><i class="c1"></i><i class="c2"></i><i class="c3"></i><i class="c4"></i> Más</div></div>
    ${tarjetaEfectividad()}
    ${tarjetaCompanero()}
    <h2 class="cd-h2">Colección de estatuas <small>${(juego.estatuas || []).length} ganadas</small></h2>
    ${(juego.estatuas || []).length ? `<div class="cd-estatuas">${juego.estatuas.map((e) => `<div class="card cd-estatua"><span>${e.icono}</span><strong>${esc(e.nombre)}</strong><small>${esc(e.motivo)} · ${esc(fechaCorta(e.fecha))}</small></div>`).join("")}</div>`
      : `<p class="vacio">Se ganan completando la semana temática, con rachas de 30, 100 y 365 días, y en el adviento.</p>`}
    ${(juego.diario || []).length ? `<div class="card"><div class="card-head"><h2>Tu ánimo estos días</h2><span class="sub">del diario</span></div>
      <div class="cd-animos">${juego.diario.slice(0, 14).reverse().map((x) => `<span title="${esc(x.fecha)}${x.texto ? ": " + esc(x.texto) : ""}"><b>${x.icono}</b><small>${esc(fechaCorta(x.fecha).split(" ")[0])}</small></span>`).join("")}</div></div>` : ""}
    <h2 class="cd-h2">Logros <small>${juego.logros.filter((l) => l.fecha).length} de ${juego.logros.length}</small></h2>
    <div class="cd-logros">${logros}</div>
    ${hist ? `<div class="card"><div class="card-head"><h2>Lo último que ganaste</h2></div><ul class="cd-hist">${hist}</ul></div>` : ""}`;
}

function tarjetaCompanero() {
  const e = juego.mascota_etapa;
  if (!e) return "";
  const nombres = ["Semilla", "Explorador", "Guardián", "Leyenda"];
  const pasos = nombres.map((n, i) => `<span class="${i <= e.indice ? "ok" : ""}${i === e.indice ? " actual" : ""}">${n}</span>`).join("<i></i>");
  return `<div class="card cd-companero">${oriSvg()}<div><small>Tu compañero</small><strong>${esc(juego.mascota_nombre)} · ${esc(e.nombre)}</strong>
      <p>${esc(e.desc)} ${e.siguiente ? `Evoluciona a <b>${esc(e.siguiente)}</b> en el nivel ${e.nivel_siguiente}.` : "¡Llegó a su forma final!"}</p>
      <div class="cd-etapas">${pasos}</div></div></div>`;
}

function tarjetaEfectividad() {
  const datos = (juego.efectividad || {})[cdEf] || {};
  const cats = Object.keys(juego.categorias);
  const cx = 130, cy = 118, R = 84;
  const punto = (i, r) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / cats.length;
    return [+(cx + r * Math.cos(a)).toFixed(1), +(cy + r * Math.sin(a)).toFixed(1)];
  };
  let svg = `<svg class="cd-radar" viewBox="0 0 260 240" role="img" aria-label="Efectividad por área">`;
  [0.25, 0.5, 0.75, 1].forEach((f) => { svg += `<polygon points="${cats.map((_, i) => punto(i, R * f).join(",")).join(" ")}" fill="none" stroke="rgba(11,34,51,.12)"/>`; });
  cats.forEach((c, i) => {
    const [x, y] = punto(i, R), [lx, ly] = punto(i, R + 18);
    svg += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="rgba(11,34,51,.1)"/>`;
    const v = datos[c];
    svg += `<text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="10.5" fill="#4a6272">${juego.categorias[c].icono} ${esc(juego.categorias[c].corto)}${v === null || v === undefined ? "" : ` ${v}%`}</text>`;
  });
  const pts = cats.map((c, i) => punto(i, R * ((datos[c] || 0) / 100)).join(",")).join(" ");
  svg += `<polygon points="${pts}" fill="rgba(16,185,129,.28)" stroke="#059669" stroke-width="2" stroke-linejoin="round"/>`;
  cats.forEach((c, i) => { if (datos[c] !== null && datos[c] !== undefined) { const [x, y] = punto(i, R * (datos[c] / 100)); svg += `<circle cx="${x}" cy="${y}" r="3.2" fill="#059669"/>`; } });
  svg += "</svg>";
  const vals = Object.values(datos).filter((v) => v !== null && v !== undefined);
  const prom = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  return `<div class="card cd-efect"><div class="card-head"><h2>Efectividad por área</h2>
      <div class="filtros" role="group" aria-label="Periodo"><button class="chip${cdEf === "7" ? " on" : ""}" data-acc="ef" data-f="7">7 días</button><button class="chip${cdEf === "30" ? " on" : ""}" data-acc="ef" data-f="30">30 días</button></div></div>
    <div class="cd-efect-cuerpo">${svg}<div class="cd-efect-txt">${prom === null ? "<p>Aún no hay datos: marca tus hábitos unos días y aquí verás en qué áreas eres más constante.</p>"
      : `<b>${prom}%</b><small>de cumplimiento promedio</small><p>Es el porcentaje de días en que cumpliste tus hábitos de cada área. Las áreas sin hábitos no se cuentan.</p>`}</div></div></div>`;
}

// ---------------------------------------------------------------- rutina del día

const R_ICONO = { tarea: "✅", habito: "🔁", evento: "📅", pausa: "☕", comida: "🍽️", estudio: "📚", libre: "⭐" };
const R_NOMBRE = { tarea: "Tarea", habito: "Hábito", evento: "Evento", pausa: "Pausa", comida: "Comida", estudio: "Estudio", libre: "Libre" };

async function cargarRutina() {
  if (cdCargandoRutina) return;
  cdCargandoRutina = true;
  try { cdRutina = await api(`/api/rutina?fecha=${cdRutinaDia}`); }
  catch (e) { cdRutina = { error: e.message }; }
  cdCargandoRutina = false;
  if (cdTab === "rutina") pintarCiudad();
}

async function accionRutina(ruta, cuerpo) {
  try {
    const r = await api(ruta, { fecha: cdRutinaDia, ...cuerpo });
    cdRutina = r.vista; juego = r.estado; guardar("juego", juego);
    pintarCiudad();
    celebrar(r.res);
    return r.res || {};
  } catch (e) { toast(e.message); return null; }
}

function vistaRutina() {
  const v = cdRutina;
  if (v && v.error) return `<div class="card cd-r-vacia"><p>No pude cargar tu rutina: ${esc(v.error)}</p><button class="btn chico" data-acc="r-dia" data-f="${cdRutinaDia}">Reintentar</button></div>`;
  const dias = `<div class="filtros cd-r-dias" role="group" aria-label="Día">
      <button class="chip${cdRutinaDia === "hoy" ? " on" : ""}" data-acc="r-dia" data-f="hoy">Hoy</button>
      <button class="chip${cdRutinaDia === "manana" ? " on" : ""}" data-acc="r-dia" data-f="manana">Mañana</button></div>`;
  if (!v || (cdRutinaDia === "hoy" ? v.fecha !== juego.hoy : v.fecha === juego.hoy)) {
    if (!cdCargandoRutina) setTimeout(cargarRutina, 0);
    return `${dias}<p class="vacio">Cargando tu rutina…</p>`;
  }
  const r = v.rutina, av = v.avance;
  const opciones = `<details class="cd-r-opc"><summary>Ajustar horario</summary><div class="cd-r-opc-cuerpo">
      <label>Desde<input type="time" name="desde" value="${r ? r.desde || "" : ""}"></label>
      <label>Hasta<input type="time" name="hasta" value="${r ? r.hasta || "22:00" : "22:00"}"></label>
      <label>Máx. tareas<input type="number" name="max_tareas" min="1" max="12" value="6"></label>
      <label>Min. por tarea<input type="number" name="minutos" min="20" max="120" step="5" value="45"></label></div></details>`;
  if (!r) {
    return `${dias}<form class="card cd-r-vacia" data-form="rutina">
      <div class="cd-r-hero">${oriSvg()}<div><h2>Tu rutina ${cdRutinaDia === "hoy" ? "de hoy" : "de mañana"}</h2>
        <p>Armo tu día por horas con tus <b>tareas pendientes de Google Tasks</b> (primero lo vencido y lo que vence pronto), tus <b>eventos</b> del calendario y tus <b>hábitos</b>. Le pongo almuerzo, cena y pausas. Tú solo vas marcando lo que cumples.</p>
        ${v.google ? "" : `<p class="cd-r-aviso">Orga no está conectado a Google: por ahora solo usaré tus hábitos. Conéctalo entrando a Orga.</p>`}</div></div>
      ${opciones}
      <button class="btn" type="submit">🗓️ Crear mi rutina</button>
      <small class="sub">También puedes pedírsela a Claude en tu chat: «ármame una rutina para hoy con mis tareas».</small>
    </form>`;
  }
  const pct = av.total ? Math.round(100 * av.hechos / av.total) : 0;
  const esHoy = v.fecha === v.hoy;
  const ahora = v.hora;
  let siguiente = null;
  const filas = r.bloques.map((b) => {
    const actual = esHoy && b.inicio <= ahora && ahora < b.fin;
    if (esHoy && !b.hecho && !siguiente && b.fin > ahora && !["comida", "pausa", "evento"].includes(b.tipo)) siguiente = b;
    const pasado = esHoy && b.fin <= ahora && !b.hecho;
    return `<div class="cd-r-fila t-${b.tipo}${b.hecho ? " hecho" : ""}${actual ? " ahora" : ""}${pasado ? " pasado" : ""}">
      <div class="cd-r-hora"><b>${b.inicio}</b><small>${b.fin}</small></div>
      <div class="card cd-r-bloque">
        <button class="cd-check ${b.hecho ? "completo" : ""}" data-acc="r-marcar" data-id="${b.id}" aria-label="${b.hecho ? "Desmarcar" : "Cumplido"}: ${esc(b.titulo)}"${!esHoy && v.fecha > v.hoy ? " disabled" : ""}>${b.hecho ? ico("check") : ""}</button>
        <div class="cd-r-txt"><div class="cd-r-tit"><span>${R_ICONO[b.tipo] || "⭐"}</span><strong>${esc(b.titulo)}</strong>${actual ? `<span class="cd-tag ahora">Ahora</span>` : ""}</div>
          <small>${R_NOMBRE[b.tipo] || ""}${b.lista ? " · " + esc(b.lista) : ""}${b.nota ? " · " + esc(b.nota) : ""}</small></div>
        <button class="icon-btn cd-x" data-acc="r-quitar" data-id="${b.id}" title="Quitar de la rutina" aria-label="Quitar ${esc(b.titulo)}">${ico("x")}</button>
      </div></div>`;
  }).join("");
  return `${dias}
    <div class="card cd-r-cab">
      <div class="cd-anillo" style="--p:${pct}"><b>${pct}%</b></div>
      <div class="cd-r-cab-txt"><small>Rutina ${esHoy ? "de hoy" : "del " + esc(fechaCorta(v.fecha))} · ${av.hechos} de ${av.total} cumplidos</small>
        <strong>${av.completa ? "¡Día cumplido! 🎉" : siguiente ? `Sigue: ${esc(siguiente.titulo)} (${siguiente.inicio})` : esc(r.resumen)}</strong>
        <p>${siguiente || av.completa ? esc(r.resumen) : "Marca cada bloque cuando lo cumplas."}${r.aviso ? ` <span class="cd-r-aviso">${esc(r.aviso)}</span>` : ""}</p>
        <span class="cd-barra"><i style="width:${pct}%"></i></span></div>
    </div>
    <div class="cd-r-lista">${filas || `<p class="vacio">La rutina quedó vacía.</p>`}</div>
    <form class="card cd-r-acc" data-form="rutina">
      ${opciones}
      <div class="cd-r-botones">
        <button class="btn sec" type="submit">↻ Rehacer con mis tareas</button>
        <button class="btn sec" type="button" data-acc="r-calendario"${v.permisos && v.permisos.calendar === false ? " disabled title=\"Google Calendar está bloqueado con el candado de Orga\"" : ""}>📅 Poner en Google Calendar</button>
        <button class="chip peligro" type="button" data-acc="r-borrar">Borrar rutina</button>
      </div>
      <small class="sub">Al marcar una tarea se completa también en Google Tasks; al marcar un hábito suma a tu ciudad. Cumplir todo: +40 XP y +25 monedas.</small>
    </form>`;
}

// ---------------------------------------------------------------- tienda

function vistaTienda() {
  const items = juego.tienda.map((t) => {
    const lleno = t.tengo >= t.max, falta = t.costo > juego.monedas;
    return `<div class="card cd-item"><span class="cd-item-ico">${t.icono}</span><strong>${esc(t.nombre)}</strong><small>${esc(t.desc)}</small>
      <small class="cd-tengo">Tienes ${t.tengo} de ${t.max}</small>
      <button class="btn chico${falta || lleno ? " sec" : ""}" data-acc="comprar" data-id="${t.id}"${falta || lleno ? " disabled" : ""}>${lleno ? "Completo" : `${t.costo} 🪙`}</button></div>`;
  }).join("");
  const propias = juego.recompensas.map((r) => `<div class="card cd-rec"><div><strong>${esc(r.nombre)}</strong><small>${r.costo} 🪙</small></div>
      <button class="btn chico${r.costo > juego.monedas ? " sec" : ""}" data-acc="canjear" data-id="${r.id}"${r.costo > juego.monedas ? " disabled" : ""}>Canjear</button>
      <button class="icon-btn cd-x" data-acc="borrar-r" data-id="${r.id}" title="Quitar" aria-label="Quitar recompensa">${ico("x")}</button></div>`).join("");
  const canjes = juego.canjes.map((c) => `<li><span>${esc(c.nombre)}</span><b>${esc(fechaCorta(c.fecha))} · −${c.costo} 🪙</b></li>`).join("");
  return `<div class="card cd-saldo"><span>🪙</span><div><b>${juego.monedas}</b><small>monedas para gastar</small></div></div>
    <h2 class="cd-h2">Para tu ciudad <small>luego acomódalos en «🎨 Personalizar mi ciudad»</small></h2>
    <div class="cd-items">${items}</div>
    <h2 class="cd-h2">Tus recompensas <small>date un gusto cuando lo ganes</small></h2>
    <div class="cd-recs">${propias || `<p class="vacio">Agrega premios reales: «Ver un capítulo», «Pedir pizza», «Una tarde libre».</p>`}</div>
    <form class="card cd-form-linea" data-form="recompensa">
      <input type="text" name="nombre" maxlength="60" placeholder="Ej.: Ver un capítulo" required aria-label="Recompensa">
      <input type="number" name="costo" min="5" max="5000" value="100" aria-label="Costo en monedas">
      <button class="btn" type="submit">${ico("mas")}Agregar</button>
    </form>
    <div class="card cd-prueba"><div><strong>🧪 Modo prueba</strong><small>Monedas gratis para probar la tienda y personalizar tu ciudad.${juego.monedas_prueba ? ` Llevas ${juego.monedas_prueba} de prueba.` : ""}</small></div>
      <div class="cd-prueba-acc"><button class="btn chico sec" data-acc="prueba" data-id="100">+100 🪙</button><button class="btn chico sec" data-acc="prueba" data-id="500">+500 🪙</button>${juego.monedas_prueba ? `<button class="btn chico sec" data-acc="prueba" data-id="0">Quitar las de prueba</button>` : ""}</div></div>
    ${canjes ? `<div class="card"><div class="card-head"><h2>Canjes recientes</h2></div><ul class="cd-hist">${canjes}</ul></div>` : ""}`;
}

// ---------------------------------------------------------------- aprende hoy

function vistaAprende() {
  const a = juego.aprende, p = a.pildora;
  let quiz;
  if (a.quiz) {
    const res = a.quiz.resultado;
    quiz = `<p class="cd-quiz-nota">Hoy acertaste <b>${a.quiz.buenas} de ${res.length}</b>. Vuelve mañana por 5 preguntas nuevas.</p>` +
      a.preguntas.map((q, i) => {
        const r = res[i];
        return `<div class="cd-q"><strong>${i + 1}. ${esc(q.pregunta)}</strong>
          ${q.opciones.map((o, k) => `<div class="cd-op${k === r.correcta ? " bien" : k === r.elegida ? " mal" : ""}">${esc(o)}</div>`).join("")}
          <small>${r.ok ? "✅" : "❌"} ${esc(r.explicacion)}</small></div>`;
      }).join("");
  } else {
    quiz = `<form data-form="quiz">` + a.preguntas.map((q, i) => `<fieldset class="cd-q"><legend>${i + 1}. ${esc(q.pregunta)}</legend>
        ${q.opciones.map((o, k) => `<label class="cd-op"><input type="radio" name="q${i}" value="${k}"${cdQuiz[i] === k ? " checked" : ""}><span>${esc(o)}</span></label>`).join("")}</fieldset>`).join("") +
      `<button class="btn" type="submit">Revisar respuestas</button><small class="sub">Hasta +30 XP de Aprendizaje · una vez al día</small></form>`;
  }
  return `<div class="card cd-pildora"><div class="cd-pildora-cab"><span>💡</span><div><small>Píldora del día · ${esc(p.tema)}</small><h2>${esc(p.titulo)}</h2></div></div>
      <p>${esc(p.texto)}</p>
      ${a.pildora_leida ? `<span class="cd-ok">${ico("check")}Leída hoy</span>` : `<button class="btn chico" data-acc="pildora">Lo leí · +5 XP</button>`}</div>
    <div class="card cd-quiz"><div class="card-head"><h2>Cuestionario diario</h2><span class="sub">5 preguntas rápidas</span></div>${quiz}</div>`;
}

// ---------------------------------------------------------------- eventos

["#cd-tabs", "#cd-nav"].forEach((sel) => $(sel) && $(sel).addEventListener("click", (e) => {
  const b = e.target.closest("[data-t]");
  if (!b) return;
  cdTab = b.dataset.t; guardar("cd-tab", cdTab);
  if (cdTab === "rutina") cdRutina = null;
  pintarCiudad();
  window.scrollTo({ top: 0 });
}));
if ($("#mc-recargar")) $("#mc-recargar").onclick = () => { toast("Actualizando…"); cargarCiudad(); };
// al volver a la app (por ejemplo, al día siguiente) se actualiza sola
document.addEventListener("visibilitychange", () => { if (!document.hidden) { cargarCiudad(); if (cdTab === "rutina") cargarRutina(); } });

function lugaresCompletos() {
  const out = {};
  for (const it of Object.keys(DIBUJO)) if (cuantos(it) > 0) out[it] = posiciones(it);
  return out;
}
function moverSel(x, y) {
  const sel = cdDiseno.sel;
  if (!sel) return;
  const lug = cdDiseno.lugares;
  // si otro objeto ya está en ese cuadro, intercambian lugar
  const antes = posiciones(sel.item)[sel.i];
  for (const [it, lista] of Object.entries(lug)) lista.forEach((p, k) => {
    if (p && Math.abs(p[0] - x) < 0.45 && Math.abs(p[1] - y) < 0.45 && !(it === sel.item && k === sel.i)) lista[k] = antes;
  });
  lug[sel.item][sel.i] = [x, y];
}

$("#cd-cuerpo").addEventListener("click", async (e) => {
  if (cdDiseno) {
    const obj = e.target.closest("[data-obj]");
    if (obj) { const [it, k] = obj.dataset.obj.split(":"); cdDiseno.sel = { item: it, i: +k }; pintarCiudad(); return; }
    const celda = e.target.closest("[data-celda]");
    if (celda) {
      if (!cdDiseno.sel) { toast("Primero toca un objeto"); return; }
      const [x, y] = celda.dataset.celda.split(",").map(Number);
      moverSel(x, y); pintarCiudad(); return;
    }
    if (e.target.closest(".cd-lote")) return;
  }
  const lote = e.target.closest(".cd-lote");
  if (lote) { cdEdif = cdEdif === lote.dataset.cat ? null : lote.dataset.cat; pintarCiudad(); return; }
  const b = e.target.closest("[data-acc]");
  if (!b || b.disabled) return;
  const id = b.dataset.id, acc = b.dataset.acc;
  const h = id && juego.habitos.find((x) => x.id === id);
  const ruta = (x) => `/api/juego/habitos/${encodeURIComponent(x)}`;
  if (acc === "disenar") {
    const p0 = juego.personal || {};
    cdDiseno = { suelo: p0.suelo || "pasto", techos: { ...(p0.techos || {}) }, nombre: p0.nombre || "", lugares: {}, sel: null };
    cdDiseno.lugares = JSON.parse(JSON.stringify(lugaresCompletos()));
    pintarCiudad(); window.scrollTo({ top: 0 }); return;
  }
  if (cdDiseno && acc && acc.startsWith("ed-")) {
    const nombreIn = $(".cd-ed-nombre"); if (nombreIn) cdDiseno.nombre = nombreIn.value;
    if (acc === "ed-sel") {
      const [it, k] = id.split(":"); cdDiseno.sel = { item: it, i: +k }; pintarCiudad();
      const m = $(".cd-mapa-editor"); if (m && posiciones(it)[+k]) m.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (acc === "ed-bodega" && cdDiseno.sel) { cdDiseno.lugares[cdDiseno.sel.item][cdDiseno.sel.i] = null; pintarCiudad(); return; }
    if (acc === "ed-sacar" && cdDiseno.sel) {
      const ocup = Object.values(cdDiseno.lugares).flat().filter(Boolean);
      let lugar = null;
      for (let i = 0; i < 9 && !lugar; i++) for (let j = 0; j < 9 && !lugar; j++)
        if (celdaLibre(i, j) && !ocup.some((p) => Math.abs(p[0] - i - 0.5) < 0.45 && Math.abs(p[1] - j - 0.5) < 0.45)) lugar = [i + 0.5, j + 0.5];
      cdDiseno.lugares[cdDiseno.sel.item][cdDiseno.sel.i] = lugar || [4.5, 2.5];
      pintarCiudad(); return;
    }
    if (acc === "ed-suelo") { cdDiseno.suelo = id; pintarCiudad(); return; }
    if (acc === "ed-techo") { if (id) cdDiseno.techos[b.dataset.cat] = id; else delete cdDiseno.techos[b.dataset.cat]; pintarCiudad(); return; }
    if (acc === "ed-comprar-suelo") {
      const s0 = ((juego.personal || {}).catalogo_suelos || {})[id];
      if (!s0 || !confirm(`¿Desbloquear el suelo «${s0.nombre}» por ${s0.costo} monedas?`)) return;
      const r = await accionJuego("/api/juego/comprar", { item: "suelo-" + id });
      if (r && r.mensaje) { cdDiseno.suelo = id; pintarCiudad(); toast(r.mensaje); }
      return;
    }
    if (acc === "ed-cancelar") { cdDiseno = null; pintarCiudad(); window.scrollTo({ top: 0 }); return; }
    if (acc === "ed-reset") {
      if (!confirm("¿Volver al diseño original? No pierdes nada de lo que compraste.")) return;
      cdDiseno = null;
      const r = await accionJuego("/api/juego/ajustes", { ciudad: { restablecer: true } });
      if (r && r.mensaje) toast(r.mensaje);
      return;
    }
    if (acc === "ed-guardar") {
      const d = cdDiseno;
      cdDiseno = null;
      const r = await accionJuego("/api/juego/ajustes", { ciudad: { lugares: d.lugares, suelo: d.suelo, techos: d.techos, nombre: d.nombre } });
      if (r && r.mensaje) { window.scrollTo({ top: 0, behavior: "smooth" }); fiesta("🏙️ Tu ciudad, a tu gusto", r.mensaje); } else { cdDiseno = d; pintarCiudad(); }
      return;
    }
  }
  if (acc === "edif") { cdEdif = cdEdif === b.dataset.cat ? null : b.dataset.cat; pintarCiudad(); return; }
  if (acc === "filtro-h") { cdFiltroH = b.dataset.f; guardar("cd-filtro-h", cdFiltroH); pintarCiudad(); return; }
  if (acc === "ir") { cdTab = b.dataset.t; guardar("cd-tab", cdTab); pintarCiudad(); window.scrollTo({ top: 0 }); return; }
  if (acc === "editar") { cdEditar = id; pintarCiudad(); const f = $(".cd-form.editando"); if (f) f.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (acc === "cancelar-ed") { cdEditar = null; pintarCiudad(); return; }
  if (acc === "ef") { cdEf = b.dataset.f; guardar("cd-ef", cdEf); pintarCiudad(); return; }
  if (acc === "r-dia") { cdRutinaDia = b.dataset.f; guardar("cd-rutina-dia", cdRutinaDia); cdRutina = null; pintarCiudad(); return; }
  if (acc === "animo") { cdAnimo = b.dataset.n; $$(".cd-cara").forEach((x) => x.classList.toggle("on", x === b)); return; }
  if (acc === "diario-editar") { cdDiarioEditar = true; cdAnimo = null; pintarCiudad(); return; }
  if (acc === "diario-cancelar") { cdDiarioEditar = false; cdAnimo = null; pintarCiudad(); return; }
  b.disabled = true;
  if (acc === "marcar") {
    const r = await accionJuego(ruta(id) + "/marcar", h.hecho_hoy ? { deshacer: true } : { modo: "completo" });
    if (r && r.mensaje && !h.hecho_hoy && r.racha >= 2) toast(`Racha de ${r.racha}. ¡Sigue así!`);
  } else if (acc === "minimo") {
    await accionJuego(ruta(id) + "/marcar", { modo: "minimo" });
  } else if (acc === "ayer") {
    const r = await accionJuego(ruta(id) + "/marcar", { dia: "ayer" });
    if (r && r.mensaje) toast("Marcado como hecho ayer");
  } else if (acc === "archivar") {
    const r = await accionJuego("/api/juego/habitos", { id, archivado: !h.archivado });
    if (r) toast(h.archivado ? "Hábito reactivado" : "Hábito archivado: no cuenta ni rompe rachas");
  } else if (acc === "borrar-h") {
    if (confirm(`¿Borrar «${h.nombre}» y todo su historial? Si solo quieres pausarlo, mejor archívalo.`)) {
      if (await accionJuego(ruta(id), undefined, "DELETE")) toast("Hábito borrado");
    } else b.disabled = false;
  } else if (acc === "mision") {
    await accionJuego(`/api/juego/misiones/${encodeURIComponent(id)}/completar`, {});
  } else if (acc === "borrar-m") {
    if (confirm("¿Borrar esta misión?")) await accionJuego(`/api/juego/misiones/${encodeURIComponent(id)}`, undefined, "DELETE");
    else b.disabled = false;
  } else if (acc === "prueba") {
    const r = await accionJuego("/api/juego/ajustes", { monedas_prueba: Number(id) });
    if (r && r.mensaje) toast(r.mensaje);
  } else if (acc === "comprar" || acc === "canjear") {
    const r = await accionJuego("/api/juego/comprar", { item: id });
    if (r && r.mensaje) fiesta(acc === "canjear" ? "🎁 ¡A disfrutarlo!" : "🛍️ Compra hecha", r.mensaje);
  } else if (acc === "borrar-r") {
    await accionJuego(`/api/juego/recompensas/${encodeURIComponent(id)}`, undefined, "DELETE");
  } else if (acc === "pildora") {
    await accionJuego("/api/juego/pildora", {});
  } else if (acc === "descanso" || acc === "descanso-fecha") {
    const fecha = acc === "descanso" ? b.dataset.f : ($(".cd-desc-fecha") || {}).value;
    if (!fecha) { toast("Elige la fecha"); b.disabled = false; return; }
    const r = await accionJuego("/api/juego/descanso", { fecha });
    if (r && r.mensaje) toast(r.mensaje);
  } else if (acc === "quitar-desc") {
    const r = await accionJuego("/api/juego/descanso", { fecha: b.dataset.f, quitar: true });
    if (r && r.mensaje) toast(r.mensaje);
  } else if (acc === "idea") {
    const x = juego.ideas[Number(b.dataset.i)];
    const r = await accionJuego("/api/juego/habitos", { nombre: x.nombre, categoria: x.categoria, dificultad: x.dificultad, cuando: x.cuando, minimo: x.minimo });
    if (r) { toast(`Agregaste «${x.nombre}»`); cdFiltroH = "todos"; guardar("cd-filtro-h", cdFiltroH); pintarCiudad(); }
  } else if (acc === "adviento") {
    const r = await accionJuego("/api/juego/adviento", { dia: Number(b.dataset.n) });
    if (r && r.mensaje && !r.regalo) fiesta(`🎄 Ventana ${b.dataset.n}`, r.mensaje.replace(/^Ventana \d+: /, ""));
  } else if (acc === "cant") {
    const r = await accionJuego(ruta(id) + "/cantidad", { cantidad: Number(b.dataset.n) });
    if (r && r.mensaje && !r.xp) toast(r.mensaje);
  } else if (acc === "recaida" || acc === "recaida-x") {
    if (acc === "recaida" && !confirm(`¿Caíste hoy en «${h.nombre}»? Se corta la racha de este hábito, pero no pierdes lo ganado.`)) { b.disabled = false; return; }
    const r = await accionJuego(ruta(id) + "/recaida", { deshacer: acc === "recaida-x" });
    if (r && r.mensaje) toast(r.mensaje);
  } else if (acc === "r-marcar") {
    const bl = cdRutina.rutina.bloques.find((x) => x.id === id);
    const r = await accionRutina("/api/rutina/bloque", { id, hecho: !bl.hecho });
    if (r && r.mensaje && !r.rutina_completa) toast(r.mensaje);
  } else if (acc === "r-quitar") {
    await accionRutina("/api/rutina/bloque", { id, quitar: true });
  } else if (acc === "r-calendario") {
    const r = await accionRutina("/api/rutina/calendario", {});
    if (r && r.mensaje) toast(r.mensaje);
  } else if (acc === "r-borrar") {
    if (confirm("¿Borrar la rutina de este día?")) { const r = await accionRutina("/api/rutina/borrar", {}); if (r) toast("Rutina borrada"); }
    else b.disabled = false;
  } else if (acc === "nombre-ori") {
    const nombre = prompt("¿Cómo quieres llamar a tu compañero?", juego.mascota_nombre || "Ori");
    if (nombre && nombre.trim()) { const r = await accionJuego("/api/juego/ajustes", { mascota: nombre.trim() }); if (r && r.mensaje) toast(r.mensaje); }
    else b.disabled = false;
  }
});

$("#cd-cuerpo").addEventListener("change", (e) => {
  if (e.target.name === "mide" || e.target.name === "clase") {
    const form = e.target.form;
    const neg = form.clase.value === "negativo";
    form.querySelector("[data-meta]").hidden = neg;
    form.querySelector("[data-cantidad]").hidden = neg || form.mide.value !== "cantidad";
  }
  if (e.target.name === "tipo") {
    const form = e.target.form;
    form.querySelectorAll("[data-ver]").forEach((el) => { el.hidden = el.dataset.ver !== e.target.value; });
  }
  const m = /^q(\d)$/.exec(e.target.name || "");
  if (m) cdQuiz[m[1]] = Number(e.target.value);
});

$("#cd-cuerpo").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, fd = new FormData(f), tipo = f.dataset.form;
  const boton = f.querySelector("[type=submit]");
  if (boton) boton.disabled = true;
  if (tipo === "habito") {
    let frecuencia = "diario";
    if (fd.get("tipo") === "dias") {
      const dias = fd.getAll("dias");
      if (!dias.length) { toast("Elige al menos un día"); boton.disabled = false; return; }
      frecuencia = dias.join(",");
    } else if (fd.get("tipo") === "semana") frecuencia = `semana:${fd.get("veces") || 3}`;
    const editando = fd.get("id");
    const r = await accionJuego("/api/juego/habitos", {
      ...(editando ? { id: editando } : {}),
      nombre: fd.get("nombre"), categoria: fd.get("categoria"), dificultad: fd.get("dificultad"),
      frecuencia, cuando: fd.get("cuando"), minimo: fd.get("minimo"), tipo: fd.get("clase") || "positivo",
      meta: fd.get("clase") !== "negativo" && fd.get("mide") === "cantidad" ? Number(fd.get("meta") || 0) : 0,
      unidad: fd.get("unidad") || "",
    });
    if (r && editando) { toast("Cambios guardados"); cdEditar = null; pintarCiudad(); }
    else if (r) { toast("Hábito creado"); cdFiltroH = "todos"; guardar("cd-filtro-h", cdFiltroH); pintarCiudad(); }
  } else if (tipo === "mision") {
    const r = await accionJuego("/api/juego/misiones", { titulo: fd.get("titulo"), categoria: fd.get("categoria"), dificultad: fd.get("dificultad"), fecha: fd.get("fecha") });
    if (r) toast("Misión creada");
  } else if (tipo === "recompensa") {
    const r = await accionJuego("/api/juego/recompensas", { nombre: fd.get("nombre"), costo: Number(fd.get("costo")) });
    if (r) toast("Recompensa agregada a la tienda");
  } else if (tipo === "rutina") {
    if (cdRutina && cdRutina.rutina && !confirm("Se va a rehacer la rutina de este día con tus tareas actuales. ¿Seguimos?")) { boton.disabled = false; return; }
    boton.textContent = "Armando tu día…";
    const r = await accionRutina("/api/rutina/crear", {
      desde: fd.get("desde") || "", hasta: fd.get("hasta") || "22:00",
      max_tareas: Number(fd.get("max_tareas") || 6), minutos: Number(fd.get("minutos") || 45),
    });
    if (r) toast(cdRutina && cdRutina.rutina && cdRutina.rutina.aviso ? cdRutina.rutina.aviso : "¡Listo! Esta es tu rutina");
  } else if (tipo === "diario") {
    const animo = cdAnimo || (juego.diario_hoy && juego.diario_hoy.animo);
    if (!animo) { toast("Elige una carita"); boton.disabled = false; return; }
    const r = await accionJuego("/api/juego/diario", { animo: Number(animo), texto: fd.get("texto") || "" });
    if (r) { cdDiarioEditar = false; cdAnimo = null; pintarCiudad(); if (r.mensaje) toast(r.mensaje); }
  } else if (tipo === "quiz") {
    const n = juego.aprende.preguntas.length;
    const resp = [...Array(n).keys()].map((i) => fd.get("q" + i));
    if (resp.some((x) => x === null)) { toast("Responde las 5 preguntas"); boton.disabled = false; return; }
    const r = await accionJuego("/api/juego/quiz", { respuestas: resp.map(Number) });
    if (r && r.buenas !== undefined) { cdQuiz = {}; toast(`Acertaste ${r.buenas} de ${n}`); }
  }
  if (boton && document.body.contains(boton)) boton.disabled = false;
});

$("#cd-cuerpo").addEventListener("keydown", (e) => {
  const lote = e.target.closest && e.target.closest(".cd-lote");
  if (lote && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); cdEdif = cdEdif === lote.dataset.cat ? null : lote.dataset.cat; pintarCiudad(); }
});

// ---------------------------------------------------------------- inicio
pintarCiudad();
cargarCiudad();
