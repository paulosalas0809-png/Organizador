import { getDb } from "@/db";
import { auditoria } from "@/db/schema";
import { ahora } from "./reloj";

export type Actor = { nombre: string; rol: string };
export const SISTEMA: Actor = { nombre: "Sistema", rol: "sistema" };

export async function auditar(actor: Actor, accion: string, detalle: string): Promise<void> {
  await (await getDb()).insert(auditoria).values({ momento: await ahora(), actor: actor.nombre, rol: actor.rol, accion, detalle });
}
