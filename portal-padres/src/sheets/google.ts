import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { leerLibro, type Celda, type Libro } from "./leerLibro";
import type { Mapeo, SheetsAdapter } from "./tipos";

type Credencial = { client_email: string; private_key: string };

function credencial(): Credencial {
  const crudo = process.env.GOOGLE_CREDENCIALES_JSON?.trim() || (process.env.GOOGLE_CREDENCIALES_ARCHIVO ? readFileSync(process.env.GOOGLE_CREDENCIALES_ARCHIVO, "utf8") : "");
  if (!crudo) throw new Error("Falta la credencial de Google (GOOGLE_CREDENCIALES_JSON o GOOGLE_CREDENCIALES_ARCHIVO).");
  let c: Partial<Credencial>;
  try { c = JSON.parse(crudo); } catch { throw new Error("La credencial de Google no es un JSON válido. Copia el archivo completo."); }
  if (!c.client_email || !c.private_key) throw new Error("La credencial de Google está incompleta: debe ser la de una cuenta de servicio.");
  return { client_email: c.client_email, private_key: c.private_key.replace(/\\n/g, "\n") };
}

/** Estado para mostrar en el panel. Nunca devuelve la clave. */
export function estadoCredencial(): { listo: boolean; correo: string; hoja: boolean; error: string } {
  const hoja = Boolean(process.env.GOOGLE_SHEET_ID?.trim());
  try { return { listo: hoja, correo: credencial().client_email, hoja, error: hoja ? "" : "Falta GOOGLE_SHEET_ID." }; }
  catch (e) { return { listo: false, correo: "", hoja, error: (e as Error).message }; }
}

let guardado: { token: string; hasta: number } | undefined;

async function acceso(): Promise<string> {
  if (guardado && guardado.hasta > Date.now()) return guardado.token;
  const c = credencial(), t = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  // Permiso de SOLO LECTURA: aunque alguien robara este acceso, no podría cambiar tu libro.
  const cuerpo = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: c.client_email, scope: "https://www.googleapis.com/auth/spreadsheets.readonly", aud: "https://oauth2.googleapis.com/token", iat: t, exp: t + 3600 })}`;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${cuerpo}.${createSign("RSA-SHA256").update(cuerpo).sign(c.private_key, "base64url")}` }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!r.ok || !j.access_token) throw new Error("Google no aceptó la credencial de la cuenta de servicio.");
  guardado = { token: j.access_token, hasta: Date.now() + ((j.expires_in ?? 3600) - 300) * 1000 };
  return j.access_token;
}

async function pedir<T>(ruta: string): Promise<T> {
  const id = process.env.GOOGLE_SHEET_ID?.trim();
  if (!id) throw new Error("Falta GOOGLE_SHEET_ID.");
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}${ruta}`, { headers: { Authorization: `Bearer ${await acceso()}` }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (r.ok) return (await r.json()) as T;
  if (r.status === 403) throw new Error(`Google no da permiso. Comparte el libro (como Lector) con ${credencial().client_email} y activa la Google Sheets API.`);
  if (r.status === 404) throw new Error("No encontré el libro: revisa GOOGLE_SHEET_ID.");
  if (r.status === 429) throw new Error("Google pidió esperar por demasiadas consultas. Se volverá a intentar solo.");
  throw new Error(`Google Sheets respondió con un error (${r.status}).`);
}

export function adaptadorGoogle(m: Mapeo): SheetsAdapter {
  return {
    nombre: "Google Sheets",
    async leer() {
      // Dos consultas por sincronización: los nombres exactos de las pestañas y luego todas juntas.
      const { sheets } = await pedir<{ sheets: { properties: { title: string } }[] }>("?fields=sheets.properties.title");
      const existe = sheets.map((s) => s.properties.title);
      const norma = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
      const pedidas = [...m.grados.pestanas, m.matricula.pestana, m.apoderados.pestana].filter(Boolean).map((p) => {
        const real = existe.find((e) => norma(e) === norma(p));
        if (real === undefined) throw new Error(`No encontré la pestaña «${p}» en el libro.`);
        return real;
      });
      const q = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" });
      for (const p of pedidas) q.append("ranges", `'${p.replace(/'/g, "''")}'`);
      const { valueRanges } = await pedir<{ valueRanges: { values?: Celda[][] }[] }>(`/values:batchGet?${q}`);
      const libro: Libro = {};
      pedidas.forEach((p, i) => (libro[p] = valueRanges[i]?.values ?? []));
      return leerLibro(libro, m);
    },
  };
}
