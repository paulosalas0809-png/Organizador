import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, gt, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { apoderados, permisosRol, sesiones, usuarios } from "@/db/schema";
import { huella, tokenAleatorio } from "./cripto";
import { Aviso } from "./errores";
import { leerAjustes } from "./ajustes";
import { permisosDe, type Permiso, type Rol } from "./permisos";

const COOKIE = { personal: "pp_personal", padre: "pp_padre" } as const;
const DURA = { personal: 12 * 3_600_000, padre: 30 * 86_400_000 } as const;
type Tipo = keyof typeof COOKIE;

export async function ip(): Promise<string> {
  const h = await headers();
  // Railway y Vercel ponen x-real-ip. Si no está, sirve el último de la lista: los anteriores los puede inventar el visitante.
  return h.get("x-real-ip")?.trim() || h.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
}

export async function abrirSesion(tipo: Tipo, id: string): Promise<void> {
  const db = await getDb();
  const token = tokenAleatorio(), t = Date.now();
  await db.delete(sesiones).where(lt(sesiones.expira, t));
  await db.insert(sesiones).values({ id: huella(token), creada: t, expira: t + DURA[tipo], ...(tipo === "personal" ? { usuarioId: id } : { apoderadoId: id }) });
  const https = (await headers()).get("x-forwarded-proto")?.startsWith("https") ?? false;
  (await cookies()).set(COOKIE[tipo], token, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: DURA[tipo] / 1000 });
}

export async function cerrarSesion(tipo: Tipo): Promise<void> {
  const c = await cookies();
  const token = c.get(COOKIE[tipo])?.value;
  if (token) await (await getDb()).delete(sesiones).where(eq(sesiones.id, huella(token)));
  c.delete(COOKIE[tipo]);
}

export type Personal = { id: string; nombre: string; usuario: string; rol: Rol; permisos: Set<Permiso> };

/** Se consulta la base en cada petición: si el Admin bloquea a alguien o le quita un permiso, aplica al instante. */
export const personalActual = cache(async (): Promise<Personal | null> => {
  const token = (await cookies()).get(COOKIE.personal)?.value;
  if (!token) return null;
  const db = await getDb();
  const [f] = await db.select({ u: usuarios }).from(sesiones).innerJoin(usuarios, eq(usuarios.id, sesiones.usuarioId))
    .where(and(eq(sesiones.id, huella(token)), gt(sesiones.expira, Date.now()), eq(usuarios.activo, true)));
  if (!f) return null;
  if (f.u.rol === "profesor" && !(await leerAjustes()).moduloProfesores) return null;
  return { id: f.u.id, nombre: f.u.nombre, usuario: f.u.usuario, rol: f.u.rol, permisos: permisosDe(f.u.rol, await db.select().from(permisosRol)) };
});

export const padreActual = cache(async () => {
  const token = (await cookies()).get(COOKIE.padre)?.value;
  if (!token) return null;
  const [f] = await (await getDb()).select({ a: apoderados }).from(sesiones).innerJoin(apoderados, eq(apoderados.id, sesiones.apoderadoId))
    .where(and(eq(sesiones.id, huella(token)), gt(sesiones.expira, Date.now())));
  return f?.a ?? null;
});

/** Para páginas: sin sesión va al ingreso; sin permiso, al inicio del panel. */
export async function paginaPersonal(permiso?: Permiso | "admin"): Promise<Personal> {
  const p = await personalActual();
  if (!p) redirect("/ingresar");
  if (permiso && !tiene(p, permiso)) redirect("/panel?sin=permiso");
  return p;
}
/** Para acciones: corta con un mensaje. Toda acción del panel empieza aquí. */
export async function exigir(permiso: Permiso | "admin"): Promise<Personal> {
  const p = await personalActual();
  if (!p) throw new Aviso("Tu sesión terminó. Vuelve a ingresar.");
  if (!tiene(p, permiso)) throw new Aviso("No tienes permiso para hacer esto.");
  return p;
}
export const tiene = (p: Personal, permiso: Permiso | "admin") => (permiso === "admin" ? p.rol === "admin" : p.permisos.has(permiso));
