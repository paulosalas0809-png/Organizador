import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { getDb } from "@/db";
import { alumnos, apoderados, matriculas, pensiones, vinculos } from "@/db/schema";
import { guardarValor, leerAjustes, leerValor } from "@/lib/ajustes";
import { auditar, SISTEMA, type Actor } from "@/lib/auditoria";
import { nuevoId } from "@/lib/cripto";
import { plano } from "./leerLibro";
import { sheetsAdapter } from "./sheetsAdapter";

export type EstadoSync = { ultimaBuena: number | null; ultimoIntento: number; error: string; fuente: string; alumnos: number; matriculas: number; apoderados: number; avisos: string[] };
export const estadoSync = () => leerValor<EstadoSync>("sync");

const trozos = <T,>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));

async function ejecutar(actor: Actor): Promise<EstadoSync> {
  const db = await getDb();
  const previo = await estadoSync();
  const adaptador = await sheetsAdapter();
  try {
    const h = await adaptador.leer();
    if (!h.alumnos.length) throw new Error("La hoja no trajo ningún alumno.");
    const { montoMatricula } = await leerAjustes();
    const avisos = [...h.avisos];

    // Un alumno se reconoce por su nombre; si hay dos iguales, por nombre y grado.
    const veces = new Map<string, Set<string>>();
    for (const a of h.alumnos) veces.set(plano(a.nombre), (veces.get(plano(a.nombre)) ?? new Set()).add(plano(a.grado)));
    const claveDe = (nombre: string, grado: string) => (veces.get(plano(nombre))?.size ?? 0) > 1 ? `${plano(nombre)}|${plano(grado)}` : plano(nombre);

    const idDe = new Map((await db.select().from(alumnos)).map((a) => [a.clave, a.id]));
    const nuevos = new Map<string, typeof alumnos.$inferInsert>();
    const agregar = (nombre: string, grado: string, seccion: string) => {
      const clave = claveDe(nombre, grado);
      if (nuevos.has(clave)) return;
      const id = idDe.get(clave) ?? nuevoId();
      idDe.set(clave, id);
      nuevos.set(clave, { id, clave, nombre, grado, seccion, enHoja: true });
    };
    for (const a of h.alumnos) agregar(a.nombre, a.grado, a.seccion);

    const pagos = new Map<string, { monto: number; fecha: string | null; tipo: string }>();
    for (const m of h.matriculas) {
      const clave = claveDe(m.nombre, m.grado);
      if (!nuevos.has(clave)) {
        if ((veces.get(plano(m.nombre))?.size ?? 0) > 1) { avisos.push(`${m.nombre}: hay dos alumnos con ese nombre y el pago de matrícula no indica bien el grado.`); continue; }
        if (m.tipo !== "Alumno nuevo") avisos.push(`${m.nombre}: pagó matrícula 2027 pero no está en la lista de su grado. Revisa que el nombre esté escrito igual.`);
        agregar(m.nombre, m.grado || "Sin grado", "");
      }
      const p = pagos.get(clave);
      pagos.set(clave, { monto: (p?.monto ?? 0) + m.monto, fecha: m.fecha ?? p?.fecha ?? null, tipo: m.tipo || p?.tipo || "" });
    }

    const filasAlumnos = [...nuevos.values()];
    const filasMatricula = filasAlumnos.map((a) => {
      const p = pagos.get(a.clave);
      return { alumnoId: a.id, estadoHoja: !p ? "pendiente" as const : p.monto >= montoMatricula ? "pagada" as const : "parcial" as const, monto: p?.monto ?? 0, fecha: p?.fecha ?? null, tipo: p?.tipo ?? "" };
    });
    const filasPension = new Map(h.pensiones.map((p) => {
      const alumnoId = idDe.get(claveDe(p.nombre, p.grado))!;
      return [`${alumnoId}-${p.mes}`, { alumnoId, anio: h.anioPensiones, mes: p.mes, monto: p.monto, pagado: p.pagado }];
    }));

    const ids = filasAlumnos.map((a) => a.id);
    const ops: BatchItem<"sqlite">[] = [];
    for (const t of trozos(filasAlumnos, 100)) ops.push(db.insert(alumnos).values(t).onConflictDoUpdate({ target: alumnos.id, set: { nombre: sql`excluded.nombre`, grado: sql`excluded.grado`, seccion: sql`excluded.seccion`, enHoja: true } }));
    for (const t of trozos(filasMatricula, 100)) ops.push(db.insert(matriculas).values(t).onConflictDoUpdate({ target: matriculas.alumnoId, set: { estadoHoja: sql`excluded.estado_hoja`, monto: sql`excluded.monto`, fecha: sql`excluded.fecha`, tipo: sql`excluded.tipo` } }));
    // Quien ya no está en la hoja se conserva (con su historial), pero deja de figurar como pagado.
    ops.push(db.update(alumnos).set({ enHoja: false }).where(notInArray(alumnos.id, ids)));
    ops.push(db.update(matriculas).set({ estadoHoja: "pendiente", monto: 0, fecha: null }).where(notInArray(matriculas.alumnoId, ids)));
    ops.push(db.delete(pensiones));
    for (const t of trozos([...filasPension.values()], 150)) ops.push(db.insert(pensiones).values(t));

    const dni = new Map((await db.select().from(apoderados)).map((a) => [a.dni, a.id]));
    for (const a of h.apoderados) {
      const claves = [...nuevos.keys()].filter((k) => k === plano(a.alumno) || k.startsWith(`${plano(a.alumno)}|`));
      if (claves.length !== 1) { avisos.push(`Apoderado de ${a.alumno}: ${claves.length ? "hay dos alumnos con ese nombre" : "no encontré a ese alumno"}; vincúlalo a mano.`); continue; }
      const id = dni.get(a.dni) ?? nuevoId();
      if (!dni.has(a.dni)) ops.push(db.insert(apoderados).values({ id, nombre: a.nombre, dni: a.dni, celular: a.celular, parentesco: a.parentesco }));
      else ops.push(db.update(apoderados).set({ nombre: a.nombre, ...(a.celular ? { celular: a.celular } : {}) }).where(eq(apoderados.id, id)));
      dni.set(a.dni, id);
      ops.push(db.insert(vinculos).values({ apoderadoId: id, alumnoId: idDe.get(claves[0])! }).onConflictDoNothing());
    }

    const pagadas = filasMatricula.filter((m) => m.estadoHoja === "pagada").map((m) => m.alumnoId);
    const yaPagadas = new Set(pagadas.length ? (await db.select({ id: matriculas.alumnoId }).from(matriculas).where(and(eq(matriculas.estadoHoja, "pagada"), inArray(matriculas.alumnoId, pagadas)))).map((m) => m.id) : []);
    await db.batch(ops as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]); // todo o nada

    const recien = filasAlumnos.filter((a) => pagadas.includes(a.id) && !yaPagadas.has(a.id));
    if (recien.length && previo?.ultimaBuena) await auditar(SISTEMA, "Matrícula pagada según la hoja", recien.map((a) => a.nombre).join(", "));
    const t = Date.now();
    const estado: EstadoSync = { ultimaBuena: t, ultimoIntento: t, error: "", fuente: adaptador.nombre, alumnos: h.alumnos.length, matriculas: pagadas.length, apoderados: h.apoderados.length, avisos: avisos.slice(0, 50) };
    await guardarValor("sync", estado);
    if (actor.rol !== "sistema") await auditar(actor, "Sincronizó la hoja", `${estado.alumnos} alumnos, ${estado.matriculas} matrículas pagadas`);
    return estado;
  } catch (e) {
    // Se conserva la última lectura buena: un corte de Google no debe borrarle nada a un padre.
    const base = previo ?? { ultimaBuena: null, alumnos: 0, matriculas: 0, apoderados: 0, avisos: [] };
    const mensaje = e instanceof Error ? e.message : "Error desconocido";
    if (!(e instanceof Error) || /SQLITE|libsql|Failed query/i.test(mensaje)) console.error("Sincronización:", e);
    const estado: EstadoSync = { ...base, ultimoIntento: Date.now(), fuente: adaptador.nombre, error: /SQLITE|Failed query/i.test(mensaje) ? "No se pudo guardar la lectura. Revisa el registro del servidor." : mensaje };
    await guardarValor("sync", estado);
    return estado;
  }
}

let enCurso: Promise<EstadoSync> | undefined;
/** Las automáticas comparten la que esté corriendo; un «Sincronizar ahora» espera y vuelve a leer, para traer lo último. */
export async function sincronizar(actor: Actor = SISTEMA): Promise<EstadoSync> {
  if (enCurso && actor.rol === "sistema") return enCurso;
  while (enCurso) await enCurso;
  enCurso = ejecutar(actor).finally(() => (enCurso = undefined));
  return enCurso;
}
/** Recién instalada, la app no tiene datos: se leen antes de abrir la primera página. */
export async function primeraLectura(): Promise<void> {
  if (!(await estadoSync())) await sincronizar();
}
/** Caché: solo vuelve a leer la hoja si pasaron los minutos configurados. */
export async function sincronizarSiToca(): Promise<void> {
  const [e, a] = [await estadoSync(), await leerAjustes()];
  if (!e || Date.now() - e.ultimoIntento > a.syncMinutos * 60_000) await sincronizar();
}
