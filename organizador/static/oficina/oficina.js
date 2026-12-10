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
  if (a.id === "lucia") return "Usa el conector «Mi Oficina IA». Lucía: revisa reporte_finanzas, explícame cómo van mis finanzas personales (hoja FINANZAS PAULO) con alertas y 3 acciones concretas, y entrégalo con entregar_trabajo. Luego haz sus tareas «Por hacer».";
  return `Usa el conector «Mi Oficina IA». Pon a trabajar a ${a.nombre} (${a.id}, ${a.rol}): mira sus tareas con ver_agente, toma las «Por hacer», hazlas de verdad (busca en la web si hace falta) y entrega cada una con entregar_trabajo. Contesta también sus mensajes.`;
}
const PROMPT_TODOS = "Usa el conector «Mi Oficina IA». Pon a trabajar a toda la oficina: revisa ver_oficina, haz una tarea «Por hacer» de cada agente (Tomás con reporte_pendientes y Lucía con reporte_finanzas), entrega cada trabajo con entregar_trabajo y al final dame un resumen de lo que entregó cada uno.";
const urlClaude = (p) => "https://claude.ai/new?q=" + encodeURIComponent(p);

// ---------------------------------------------------------------- dibujo de la oficina (isométrico)
const T = 44, OX = 250, OY = 40;
const iso = (x, y, z = 0) => [+((x - y) * T / 2 + OX).toFixed(1), +((x + y) * T / 4 + OY - z).toFixed(1)];
const P = (...p) => p.map((q) => q.join(",")).join(" ");
function caja(x, y, w, d, h, z, c) {
  const a = iso(x, y + d, z), b = iso(x + w, y + d, z), cc = iso(x + w, y, z);
  const at = iso(x, y + d, z + h), bt = iso(x + w, y + d, z + h), ct = iso(x + w, y, z + h), dt = iso(x, y, z + h);
  return `<polygon points="${P(a, b, bt, at)}" fill="${c[0]}"/><polygon points="${P(b, cc, ct, bt)}" fill="${c[1]}"/><polygon points="${P(at, bt, ct, dt)}" fill="${c[2]}"/>`;
}
const PUESTOS = [[1, 1.2], [3.6, 1.2], [6.2, 1.2], [8.8, 1.2], [1, 5.1], [3.6, 5.1], [6.2, 5.1], [8.8, 5.1]];

function persona(a, x, y) {
  const [px, py] = iso(x, y);
  const trab = a.estado === "trabajando", pausa = a.estado === "pausa";
  return `<g class="of-persona${trab ? " trab" : ""}${pausa ? " zz" : ""}">
    <ellipse cx="${px}" cy="${py + 2}" rx="11" ry="4" fill="rgba(0,0,0,.18)"/>
    <rect x="${px - 10}" y="${py - 22}" width="20" height="22" rx="8" fill="${a.color}"/>
    <rect x="${px - 3}" y="${py - 22}" width="6" height="7" rx="2" fill="rgba(255,255,255,.5)"/>
    <circle cx="${px}" cy="${py - 31}" r="10" fill="${a.piel}"/>
    <path d="M${px - 10.5} ${py - 31}q0 -12 10.5 -12q10.5 0 10.5 12q-3 -6 -10.5 -6q-7.5 0 -10.5 6z" fill="${a.pelo}"/>
    ${pausa ? `<path d="M${px - 6} ${py - 30}h4M${px + 2} ${py - 30}h4" stroke="#1e1b4b" stroke-width="1.6" stroke-linecap="round"/>`
      : `<circle cx="${px - 3.6}" cy="${py - 30}" r="1.6" fill="#1e1b4b"/><circle cx="${px + 3.6}" cy="${py - 30}" r="1.6" fill="#1e1b4b"/>`}
    <path d="M${px - 3} ${py - 25.5}q3 2.4 6 0" stroke="#1e1b4b" stroke-width="1.3" fill="none" stroke-linecap="round"/>
    <g class="of-brazos"><rect x="${px - 15}" y="${py - 17}" width="7" height="5" rx="2.5" fill="${a.piel}"/><rect x="${px + 8}" y="${py - 17}" width="7" height="5" rx="2.5" fill="${a.piel}"/></g>
  </g>`;
}

function puesto(a, i) {
  const [x, y] = PUESTOS[i];
  const st = ESTADO[a.estado] || ESTADO.libre;
  const [nx, ny] = iso(x + 0.75, y + 1.15);
  let s = `<g class="of-puesto${sel === a.id ? " sel" : ""}" data-ag="${a.id}" role="button" tabindex="0" aria-label="${esc(a.nombre)}, ${esc(a.rol)}">`;
  // alfombra del puesto (se ilumina al elegirlo)
  s += `<polygon class="of-alfombra" points="${P(iso(x - 0.2, y - 0.6), iso(x + 1.7, y - 0.6), iso(x + 1.7, y + 1.5), iso(x - 0.2, y + 1.5))}" fill="${a.color}" opacity="${sel === a.id ? ".34" : ".12"}"/>`;
  // silla y persona detrás del escritorio
  s += caja(x + 0.5, y - 0.45, 0.5, 0.4, 7, 0, ["#334155", "#1e293b", "#475569"]);
  s += persona(a, x + 0.75, y - 0.05);
  // escritorio con pantalla
  s += caja(x, y + 0.2, 1.5, 0.75, 14, 0, ["#d6b88c", "#b8966a", "#ead4b0"]);
  s += caja(x + 0.35, y + 0.35, 0.8, 0.1, 13, 14, ["#0f172a", "#1e293b", "#334155"]);
  const [mx, my] = iso(x + 0.75, y + 0.45, 21);
  s += `<rect class="of-luz${a.estado === "trabajando" ? " on" : ""}" x="${mx - 13}" y="${my - 6}" width="26" height="9" rx="2" fill="${a.estado === "trabajando" ? "#38bdf8" : "#1e293b"}" opacity=".85"/>`;
  s += `<text x="${mx}" y="${my + 1.5}" text-anchor="middle" font-size="7">${a.emoji}</text>`;
  // globo de estado y nombre: van en una capa encima de todo para que nunca queden tapados
  const [bx, by] = iso(x + 0.75, y - 0.05, 52);
  const abre = `<g class="of-encima${sel === a.id ? " sel" : ""}" data-ag="${a.id}">`;
  let g = abre + `<g class="of-globo"><rect x="${bx - 13}" y="${by - 13}" width="26" height="20" rx="10" fill="#fff" stroke="${st.c}" stroke-width="2"/><text x="${bx}" y="${by + 2}" text-anchor="middle" font-size="11">${st.b}</text></g>`;
  g += "</g>";
  const e = abre + `<g class="of-tag"><rect x="${nx - 30}" y="${ny - 2}" width="60" height="17" rx="8.5" fill="rgba(15,23,42,.82)"/><circle cx="${nx - 21}" cy="${ny + 6.5}" r="3.2" fill="${st.c}"/><text x="${nx + 3}" y="${ny + 10}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">${esc(a.nombre)}</text></g></g>`;
  return [s + "</g>", g, e];
}

function planta(x, y) {
  const [px, py] = iso(x, y);
  return caja(x - 0.18, y - 0.18, 0.36, 0.36, 9, 0, ["#b45309", "#92400e", "#d97706"]) +
    `<circle cx="${px}" cy="${py - 18}" r="10" fill="#16a34a"/><circle cx="${px - 6}" cy="${py - 23}" r="7" fill="#22c55e"/><circle cx="${px + 6}" cy="${py - 22}" r="6" fill="#15803d"/>`;
}

function svgOficina() {
  const W = 11, D = 8;
  const noche = new Date().getHours() >= 19 || new Date().getHours() < 6;
  let s = `<svg class="of-svg" viewBox="66 -36 436 300" role="img" aria-label="Tu oficina con 8 agentes">`;
  // paredes
  s += `<polygon points="${P(iso(0, 0), iso(0, 0, 70), iso(W, 0, 70), iso(W, 0))}" fill="${noche ? "#312e81" : "#e0e7ff"}"/>`;
  s += `<polygon points="${P(iso(0, 0), iso(0, 0, 70), iso(0, D, 70), iso(0, D))}" fill="${noche ? "#1e1b4b" : "#c7d2fe"}"/>`;
  // ventanas
  for (const x of [1.5, 4.2, 6.9]) {
    s += `<polygon points="${P(iso(x, 0, 24), iso(x, 0, 58), iso(x + 1.8, 0, 58), iso(x + 1.8, 0, 24))}" fill="${noche ? "#0b1026" : "#bae6fd"}" stroke="#fff" stroke-width="2"/>`;
    if (noche) s += `<circle cx="${iso(x + 0.6, 0, 48)[0]}" cy="${iso(x + 0.6, 0, 48)[1]}" r="1.4" fill="#fde68a"/>`;
  }
  // pizarra en la pared izquierda
  s += `<polygon points="${P(iso(0, 1.4, 22), iso(0, 1.4, 54), iso(0, 4.6, 54), iso(0, 4.6, 22))}" fill="#fff" stroke="#94a3b8" stroke-width="2"/>`;
  s += `<text x="${iso(0, 3, 38)[0]}" y="${iso(0, 3, 38)[1]}" text-anchor="middle" font-size="13">🎯📈</text>`;
  // piso
  s += `<polygon points="${P(iso(0, 0), iso(W, 0), iso(W, D), iso(0, D))}" fill="${noche ? "#3f3a6b" : "#f1f0ff"}"/>`;
  for (let i = 1; i < W; i++) s += `<line x1="${iso(i, 0)[0]}" y1="${iso(i, 0)[1]}" x2="${iso(i, D)[0]}" y2="${iso(i, D)[1]}" stroke="${noche ? "#4c4680" : "#e2e0fb"}"/>`;
  for (let j = 1; j < D; j++) s += `<line x1="${iso(0, j)[0]}" y1="${iso(0, j)[1]}" x2="${iso(W, j)[0]}" y2="${iso(W, j)[1]}" stroke="${noche ? "#4c4680" : "#e2e0fb"}"/>`;
  // bordes del piso
  s += `<polygon points="${P(iso(0, D), iso(W, D), iso(W, D, -8), iso(0, D, -8))}" fill="#6d5bd0"/><polygon points="${P(iso(W, 0), iso(W, D), iso(W, D, -8), iso(W, 0, -8))}" fill="#5443b8"/>`;
  // objetos ordenados por profundidad
  const obj = [];
  const globos = [], nombres = [];
  of.agentes.forEach((a, i) => { const [cuerpo, globo, nombre] = puesto(a, i); obj.push([PUESTOS[i][0] + PUESTOS[i][1] + 1, cuerpo]); globos.push(globo); nombres.push(nombre); });
  obj.push([0.6 + 7.4, planta(0.6, 7.4)], [10.5 + 0.5, planta(10.5, 0.5)], [10.5 + 3.4, planta(10.5, 3.4)]);
  obj.push([5.5 + 3.5, caja(4.6, 3.35, 1.8, 0.35, 6, 0, ["#a5b4fc", "#818cf8", "#c7d2fe"])]); // mesa central
  const [cx, cy] = iso(5.5, 3.5, 10);
  obj.push([9.3, `<text x="${cx}" y="${cy}" text-anchor="middle" font-size="10">☕🥐</text>`]);
  obj.sort((p, q) => p[0] - q[0]).forEach(([, o]) => { s += o; });
  return s + globos.join("") + nombres.join("") + "</svg>";
}

// ---------------------------------------------------------------- vistas
function pintar() {
  if (!of) return;
  const r = of.resumen;
  $("#of-sub").textContent = `${of.agentes.length} agentes · ${r.trabajando} trabajando · ${r.para_revisar} para revisar`;
  $$("#of-n-rev, #of-n-rev-cel").forEach((el) => { el.textContent = r.para_revisar || ""; });
  $$("#of-tabs [data-t], #of-nav [data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  const v = { oficina: vistaOficina, revisar: vistaRevisar, tablero: vistaTablero, ayuda: vistaAyuda }[tab] || vistaOficina;
  $("#of-cuerpo").innerHTML = v();
}

function vistaOficina() {
  const a = agente(sel);
  const fila = of.agentes.map((x) => `<button class="of-mini${x.id === sel ? " on" : ""}" data-ag="${x.id}" title="${esc(x.nombre)} · ${esc(x.rol)}">
      <span class="of-cara" style="--c:${x.color}">${x.emoji}<i style="background:${(ESTADO[x.estado] || ESTADO.libre).c}"></i></span><small>${esc(x.nombre)}</small></button>`).join("");
  return `<div class="card of-mapa">${svgOficina()}
      <a class="btn of-todos" href="${urlClaude(PROMPT_TODOS)}" target="_blank" rel="noopener">▶ Poner a trabajar a toda la oficina</a></div>
    <div class="of-fila">${fila}</div>
    ${panelAgente(a)}`;
}

function panelAgente(a) {
  const st = ESTADO[a.estado] || ESTADO.libre;
  const abiertas = a.tareas.filter((t) => t.estado !== "hecha").length;
  const rev = a.entregas.filter((e) => e.estado === "revision").length;
  const tabs = [["resumen", "Resumen"], ["tareas", `Tareas${abiertas ? ` · ${abiertas}` : ""}`], ["entregas", `Entregas${rev ? ` · ${rev}` : ""}`], ["chat", `Chat${a.sin_leer ? ` · ${a.sin_leer}` : ""}`]];
  let cuerpo = "";
  if (subtab === "tareas") cuerpo = listaTareas(a.tareas, false) + formTarea(a);
  else if (subtab === "entregas") cuerpo = a.entregas.length ? a.entregas.map((e) => tarjetaEntrega(e, false)).join("") : `<p class="vacio">Aún no entrega nada. Pulsa «Poner a trabajar en Claude».</p>`;
  else if (subtab === "chat") cuerpo = vistaChat(a);
  else cuerpo = resumenAgente(a);
  return `<section class="card of-panel" style="--c:${a.color}">
    <div class="of-panel-top">
      <span class="of-avatar">${a.emoji}</span>
      <div class="of-panel-txt"><strong>${esc(a.nombre)} <small>· ${esc(a.equipo)}</small></strong><span>${esc(a.rol)}</span>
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

function resumenAgente(a) {
  let rep = "";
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
        <button class="btn chico sec of-borrar" data-acc="borrar-e" data-id="${e.id}">Borrar</button>
      </div>` : ""}
  </article>`;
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
      <li><b>Tomás y Lucía trabajan solos</b>: sus reportes de pendientes y de tus finanzas personales se actualizan sin que hagas nada.</li>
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
  if (acc === "copiar-url") { try { await navigator.clipboard.writeText(conector); toast("Enlace copiado"); } catch (err) { toast("No se pudo copiar"); } }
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
  } else if (f.dataset.form === "msg") {
    const r = await accion("/api/oficina/mensajes", { agente: f.dataset.ag, texto: d.texto }, "Mensaje enviado");
    if (r) { const c = $(".of-chat"); if (c) c.scrollTop = c.scrollHeight; const i = $(".of-form.fila input"); if (i) i.focus(); }
  }
  if (boton && document.body.contains(boton)) boton.disabled = false;
});

pintar();
cargar();
