import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { alumnos, apoderados, codigosQr, matriculas, sesiones, vinculos } from "@/db/schema";
import { leerAjustes, secreto } from "./ajustes";
import { auditar, type Actor } from "./auditoria";
import { cifrarClave, claveCorrecta, firmar, huella, iguales, nuevoId } from "./cripto";
import { Aviso } from "./errores";
import { frenar, soltar } from "./freno";
import { matriculaPagada } from "./pagos";

const LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin 0/O ni 1/I
const MAX_INTENTOS = 5;

/** Token del QR: identificador al azar + firma. No lleva nombres, DNI ni claves. */
export async function tokenDe(id: string): Promise<string> {
  return `${id}.${firmar(await secreto(), `qr:${id}`).toString("base64url")}`;
}
export async function codigoDe(id: string): Promise<string> {
  const c = [...firmar(await secreto(), `codigo:${id}`).subarray(0, 10)].map((b) => LETRAS[b % 32]).join("");
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}
const huellaCodigo = async (codigo: string) => huella(`${await secreto()}|${codigo.toUpperCase().replace(/[^A-Z0-9]/g, "")}`);

export async function hijosDe(apoderadoId: string) {
  const db = await getDb();
  const f = await db.select({ a: alumnos, m: matriculas }).from(vinculos).innerJoin(alumnos, eq(alumnos.id, vinculos.alumnoId))
    .leftJoin(matriculas, eq(matriculas.alumnoId, alumnos.id)).where(eq(vinculos.apoderadoId, apoderadoId)).orderBy(alumnos.nombre);
  return f.map(({ a, m }) => ({ ...a, grado: a.gradoManual || a.grado, habilitado: matriculaPagada(m), matricula: m }));
}
export const estaHabilitado = async (apoderadoId: string) => (await hijosDe(apoderadoId)).some((h) => h.habilitado);

export async function qrVigente(apoderadoId: string) {
  return (await (await getDb()).select().from(codigosQr).where(eq(codigosQr.apoderadoId, apoderadoId)).orderBy(desc(codigosQr.creado)).limit(1))[0];
}

/** Corta el acceso por completo: invalida el QR, cierra las sesiones y borra el PIN del padre. */
export async function revocarAcceso(apoderadoId: string, actor: Actor, motivo: string): Promise<void> {
  const db = await getDb();
  const ap = await db.query.apoderados.findFirst({ where: eq(apoderados.id, apoderadoId) });
  if (!ap) throw new Aviso("No encontré a ese apoderado.");
  await db.batch([
    db.update(codigosQr).set({ estado: "revocado", revocado: Date.now() }).where(and(eq(codigosQr.apoderadoId, apoderadoId), sql`${codigosQr.estado} <> 'revocado'`)),
    db.delete(sesiones).where(eq(sesiones.apoderadoId, apoderadoId)),
    db.update(apoderados).set({ pinHash: null, activado: null }).where(eq(apoderados.id, apoderadoId)),
  ]);
  await auditar(actor, "Revocó acceso QR", `${ap.nombre}${motivo ? ` · ${motivo}` : ""}`);
}

/** Crea un QR nuevo. Quien llama decide si antes hay que revocar el anterior. Devuelve el PIN solo esta vez. */
export async function emitirQr(apoderadoId: string, actor: Actor): Promise<{ id: string; pin: string | null }> {
  const db = await getDb();
  const ap = await db.query.apoderados.findFirst({ where: eq(apoderados.id, apoderadoId) });
  if (!ap) throw new Aviso("No encontré a ese apoderado.");
  if (!(await estaHabilitado(apoderadoId))) throw new Aviso("El QR sigue bloqueado: la matrícula 2027 todavía no figura como pagada.");
  const v = await qrVigente(apoderadoId);
  if (v && (v.estado === "usado" || (v.estado === "activo" && v.expira > Date.now()))) throw new Aviso("Este apoderado ya tiene un acceso vigente.");
  const { qrDias, activacion } = await leerAjustes();
  const id = nuevoId();
  const pin = activacion === "pin" ? String(parseInt(huella(nuevoId()).slice(0, 10), 16) % 1_000_000).padStart(6, "0") : null;
  await db.batch([
    db.update(codigosQr).set({ estado: "revocado", revocado: Date.now() }).where(and(eq(codigosQr.apoderadoId, apoderadoId), eq(codigosQr.estado, "activo"))),
    db.insert(codigosQr).values({ id, apoderadoId, codigoHash: await huellaCodigo(await codigoDe(id)), pinHash: pin ? await cifrarClave(pin) : null, creado: Date.now(), creadoPor: actor.nombre, expira: Date.now() + qrDias * 86_400_000 }),
  ]);
  await auditar(actor, "Generó código QR", ap.nombre);
  return { id, pin };
}

const NO_VALIDO = "Este código no es válido o ya no está vigente. Pide uno nuevo al colegio.";

async function buscar(entrada: string) {
  const db = await getDb();
  const [id, firma] = entrada.trim().split(".");
  if (firma !== undefined) {
    if (!iguales(entrada.trim(), await tokenDe(id))) return undefined;
    return db.query.codigosQr.findFirst({ where: eq(codigosQr.id, id) });
  }
  return db.query.codigosQr.findFirst({ where: eq(codigosQr.codigoHash, await huellaCodigo(entrada)) });
}

export function revisarPin(pin: string, dni: string): void {
  if (!/^\d{6}$/.test(pin)) throw new Aviso("Tu PIN debe tener 6 números.");
  if (/^(\d)\1+$/.test(pin) || "01234567890".includes(pin) || "09876543210".includes(pin) || dni.includes(pin)) throw new Aviso("Ese PIN es fácil de adivinar. Elige otro que no sea tu DNI ni números seguidos.");
}

/** Primer ingreso del padre: QR (o código de respaldo) + dato secreto + PIN nuevo. Devuelve el id del apoderado. */
export async function activarQr(entrada: string, dato: string, pin: string, ip: string): Promise<string> {
  await frenar(`activar:${ip}`, 20);
  const db = await getDb();
  const qr = await buscar(entrada);
  if (qr?.estado === "usado") throw new Aviso("Este código ya fue usado. Entra con tu DNI y tu PIN.");
  if (!qr || qr.estado !== "activo" || qr.expira < Date.now()) throw new Aviso(NO_VALIDO);
  const ap = (await db.query.apoderados.findFirst({ where: eq(apoderados.id, qr.apoderadoId) }))!;
  if (!(await estaHabilitado(ap.id))) throw new Aviso("El acceso todavía no está habilitado. Comunícate con el colegio.");

  // Se descuenta el intento antes de comparar: varios envíos a la vez no se saltan el límite.
  const [contado] = await db.update(codigosQr).set({ intentos: sql`${codigosQr.intentos} + 1` }).where(and(eq(codigosQr.id, qr.id), eq(codigosQr.estado, "activo"), sql`${codigosQr.intentos} < ${MAX_INTENTOS}`)).returning();
  if (!contado) throw new Aviso(NO_VALIDO);
  const correcto = qr.pinHash ? await claveCorrecta(dato.trim(), qr.pinHash) : iguales(dato.toUpperCase().replace(/[\s.-]/g, ""), ap.dni);
  if (!correcto) {
    const quedan = MAX_INTENTOS - contado.intentos;
    if (quedan <= 0) {
      await db.update(codigosQr).set({ estado: "revocado", revocado: Date.now() }).where(eq(codigosQr.id, qr.id));
      await auditar({ nombre: "Sistema", rol: "sistema" }, "Bloqueó un QR por intentos fallidos", ap.nombre);
      throw new Aviso("El código se bloqueó por seguridad. Pide uno nuevo al colegio.");
    }
    throw new Aviso(`${qr.pinHash ? "El PIN del colegio" : "El DNI"} no coincide. Te ${quedan === 1 ? "queda 1 intento" : `quedan ${quedan} intentos`}.`);
  }
  try { revisarPin(pin, ap.dni); } catch (e) {
    await db.update(codigosQr).set({ intentos: sql`${codigosQr.intentos} - 1` }).where(eq(codigosQr.id, qr.id));
    throw e;
  }
  const pinHash = await cifrarClave(pin);
  const usado = await db.update(codigosQr).set({ estado: "usado", usado: Date.now() }).where(and(eq(codigosQr.id, qr.id), eq(codigosQr.estado, "activo"))).returning();
  if (!usado.length) throw new Aviso(NO_VALIDO);
  await db.update(apoderados).set({ pinHash, activado: Date.now(), ultimoIngreso: Date.now() }).where(eq(apoderados.id, ap.id));
  await soltar(`activar:${ip}`);
  await auditar({ nombre: ap.nombre, rol: "padre" }, "Activó su acceso", "Primer ingreso con QR");
  return ap.id;
}

export async function ingresarPadre(dniCrudo: string, pin: string, ip: string): Promise<string> {
  const dni = dniCrudo.toUpperCase().replace(/[\s.-]/g, "").slice(0, 12);
  await frenar(`padre-ip:${ip}`, 40);
  await frenar(`padre:${dni}`, 5);
  const db = await getDb();
  const ap = await db.query.apoderados.findFirst({ where: eq(apoderados.dni, dni) });
  if (!(await claveCorrecta(pin, ap?.pinHash)) || !ap) throw new Aviso("El DNI o el PIN no coinciden. Si es tu primera vez, usa el QR que te dio el colegio.");
  await soltar(`padre:${dni}`);
  await db.update(apoderados).set({ ultimoIngreso: Date.now() }).where(eq(apoderados.id, ap.id));
  return ap.id;
}
