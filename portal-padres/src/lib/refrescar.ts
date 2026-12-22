import { after } from "next/server";
import { primeraLectura, sincronizarSiToca } from "@/sheets/sincronizar";

/** La primera vez espera la lectura; después la página abre al instante con lo guardado y se actualiza por detrás. */
export async function refrescarDatos(): Promise<void> {
  await primeraLectura();
  after(() => sincronizarSiToca().catch((e) => console.error("Sincronización:", e)));
}
