import QRCode from "qrcode";
import { headers } from "next/headers";
import { codigoDe, tokenDe } from "./qr";

export async function direccion(): Promise<string> {
  const fija = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (fija) return fija;
  const h = await headers();
  return `${h.get("x-forwarded-proto")?.split(",")[0] ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function lineas(texto: string, max: number, tope: number): string[] {
  const l: string[] = [];
  for (const p of texto.split(" ")) {
    if (l.length && `${l.at(-1)} ${p}`.length <= max) l[l.length - 1] += ` ${p}`;
    else l.push(p);
  }
  return l.length > tope ? [...l.slice(0, tope - 1), `${l[tope - 1].slice(0, max - 1)}…`] : l;
}

export const ANCHO = 560;

/** Tarjeta completa en un solo SVG: se ve, se imprime y se descarga exactamente igual. */
export async function tarjeta(qrId: string, colegio: string, alumnos: { nombre: string; grado: string }[], activacion: "dni" | "pin") {
  const base = await direccion();
  const enlace = `${base}/activar#${await tokenDe(qrId)}`;
  const codigo = await codigoDe(qrId);
  const qr = QRCode.create(enlace, { errorCorrectionLevel: "M" }).modules;
  const lado = 300, u = lado / (qr.size + 8);
  let d = "";
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.get(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;

  let y = 0;
  const cuerpo: string[] = [];
  const t = (txt: string, tam: number, peso = 400, color = "#1a211e", x = ANCHO / 2, ancla = "middle") => cuerpo.push(`<text x="${x}" y="${y}" font-size="${tam}" font-weight="${peso}" fill="${color}" text-anchor="${ancla}">${esc(txt)}</text>`);
  const titulo = lineas(colegio, 34, 2);
  const altoCab = 58 + titulo.length * 32;
  y = 44; for (const l of titulo) { t(l, 26, 700, "#ffffff"); y += 32; }
  t("Portal de Padres 2027", 18, 400, "#f7d04f");
  y = altoCab + 42;
  for (const a of alumnos.slice(0, 4)) {
    for (const l of lineas(a.nombre, 36, 2)) { t(l, 23, 700); y += 27; }
    t(a.grado, 16, 400, "#55615b"); y += 32;
  }
  y -= 18;
  cuerpo.push(`<g transform="translate(${(ANCHO - lado) / 2} ${y}) scale(${u})"><path d="${d}" fill="#000" shape-rendering="crispEdges"/></g>`);
  y += lado + 18;
  t("Código de respaldo", 15, 400, "#55615b"); y += 34;
  t(codigo, 30, 700); y += 26;
  cuerpo.push(`<line x1="40" x2="${ANCHO - 40}" y1="${y}" y2="${y}" stroke="#d5ddd8"/>`); y += 34;
  const pasos = ["Abre la cámara de tu celular y apunta al código QR.", activacion === "dni" ? "Escribe el DNI del apoderado." : "Escribe el PIN que te dio el colegio.", "Crea tu PIN de 6 números. ¡Listo!"];
  pasos.forEach((p, i) => { t(`${i + 1}.`, 17, 700, "#1d4a3c", 48, "start"); t(p, 17, 400, "#1a211e", 74, "start"); y += 28; });
  y += 6; t(`¿Sin cámara? Entra a ${base.replace(/^https?:\/\//, "")}/activar`, 14, 400, "#55615b"); y += 22;
  t("Es personal. No compartas esta tarjeta.", 14, 700, "#55615b"); y += 28;
  const alto = Math.round(y);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ANCHO}" height="${alto}" viewBox="0 0 ${ANCHO} ${alto}" font-family="'Segoe UI', Roboto, Helvetica, Arial, sans-serif"><rect width="${ANCHO}" height="${alto}" rx="18" fill="#fff" stroke="#d5ddd8"/><path d="M0 ${altoCab}V18a18 18 0 0 1 18-18h${ANCHO - 36}a18 18 0 0 1 18 18v${altoCab - 18}z" fill="#1d4a3c"/>${cuerpo.join("")}</svg>`;
  return { svg, alto, enlace, codigo, base };
}
