"use strict";
// Utilidades de la app «Mi Ciudad» (independiente de Orga)

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ico = (n) => `<svg class="ic"><use href="#i-${n}"/></svg>`;

function guardar(clave, valor) { try { localStorage.setItem("mc-" + clave, JSON.stringify(valor)); } catch (e) {} }
function leer(clave, defecto) {
  try { const v = localStorage.getItem("mc-" + clave); return v ? JSON.parse(v) : defecto; } catch (e) { return defecto; }
}

function toast(texto) {
  const t = $("#toast");
  t.textContent = texto;
  t.classList.add("ver");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("ver"), 2800);
}

async function api(ruta, cuerpo, metodo) {
  const opciones = metodo ? { method: metodo } : cuerpo === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo),
  };
  let r;
  try { r = await fetch(ruta, opciones); } catch (e) { throw new Error("Sin conexión. Revisa tu internet."); }
  if (r.status === 401) { location.href = "/ciudad/entrar"; throw new Error("Sesión cerrada"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Algo salió mal");
  return j;
}
