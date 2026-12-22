"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { aceptaciones, incidencias, incidenciasLeidas } from "@/db/schema";
import { campo, correr, type Estado } from "@/lib/accion";
import { auditar } from "@/lib/auditoria";
import { Aviso } from "@/lib/errores";
import { reglamentoVigente } from "@/lib/padre";
import { activarQr, hijosDe, ingresarPadre } from "@/lib/qr";
import { ahora } from "@/lib/reloj";
import { abrirSesion, cerrarSesion, ip, padreActual } from "@/lib/sesion";
import { primeraLectura, sincronizarSiToca } from "@/sheets/sincronizar";

async function padre() {
  const p = await padreActual();
  if (!p) throw new Aviso("Tu sesión terminó. Vuelve a ingresar.");
  return p;
}

export async function activar(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const pin = campo(fd, "pin");
    if (pin !== campo(fd, "pin2")) throw new Aviso("Los dos PIN no son iguales.");
    await sincronizarSiToca();
    const id = await activarQr(campo(fd, "codigo").slice(0, 200), campo(fd, "dato").slice(0, 20), pin, await ip());
    await abrirSesion("padre", id);
    redirect("/padre");
  });
}
export async function entrarPadre(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    await primeraLectura();
    await abrirSesion("padre", await ingresarPadre(campo(fd, "dni"), campo(fd, "pin").slice(0, 12), await ip()));
    redirect("/padre");
  });
}
export async function salirPadre() {
  await cerrarSesion("padre");
  redirect("/entrar");
}

export async function marcarEnterado(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await padre(), db = await getDb();
    const inc = await db.query.incidencias.findFirst({ where: eq(incidencias.id, campo(fd, "id")) });
    if (!inc || !(await hijosDe(p.id)).some((h) => h.id === inc.alumnoId && h.habilitado)) throw new Aviso("No encontré esa incidencia.");
    // Confirma la versión que tenía en pantalla: si el colegio la editó mientras tanto, primero debe leer el cambio.
    if (Number(campo(fd, "version")) !== inc.version) { revalidatePath("/padre", "layout"); throw new Aviso("El colegio actualizó esta incidencia. Léela otra vez antes de confirmar."); }
    const r = await db.insert(incidenciasLeidas).values({ incidenciaId: inc.id, apoderadoId: p.id, version: inc.version, leida: await ahora() }).onConflictDoNothing().returning();
    if (r.length) await auditar({ nombre: p.nombre, rol: "padre" }, "Marcó «Enterado»", `Incidencia del ${inc.fecha}: ${inc.categoria}`);
    revalidatePath("/padre", "layout");
  });
}
export async function aceptarReglamento(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await padre(), r = await reglamentoVigente();
    if (!r || r.id !== campo(fd, "id")) { revalidatePath("/padre", "layout"); throw new Aviso("Hay una versión nueva del reglamento. Léela antes de aceptar."); }
    const n = await (await getDb()).insert(aceptaciones).values({ reglamentoId: r.id, apoderadoId: p.id, aceptado: await ahora() }).onConflictDoNothing().returning();
    if (n.length) await auditar({ nombre: p.nombre, rol: "padre" }, "Aceptó el reglamento", `${r.titulo}, versión ${r.version}`);
    revalidatePath("/padre", "layout");
  });
}
