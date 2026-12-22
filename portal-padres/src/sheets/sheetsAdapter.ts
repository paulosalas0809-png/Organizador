import { esDemo } from "@/lib/entorno";
import { leerValor } from "@/lib/ajustes";
import { adaptadorDemo } from "./demo";
import { adaptadorGoogle } from "./google";
import { MAPEO_INICIAL, type Mapeo, type SheetsAdapter } from "./tipos";

/**
 * sheetsAdapter: la única puerta entre el portal y la hoja de cálculo. Solo se usa en el servidor.
 * El resto de la app trabaja con `DatosHoja` y no sabe si viene de Google o de la hoja de ejemplo.
 * Para otra fuente (Excel, otro sistema) basta con otro objeto que cumpla `SheetsAdapter`.
 */
export async function leerMapeo(): Promise<Mapeo> {
  const g = await leerValor<Partial<Mapeo>>("mapeo");
  return { grados: { ...MAPEO_INICIAL.grados, ...g?.grados }, matricula: { ...MAPEO_INICIAL.matricula, ...g?.matricula }, apoderados: { ...MAPEO_INICIAL.apoderados, ...g?.apoderados } };
}
export async function sheetsAdapter(): Promise<SheetsAdapter> {
  return esDemo() ? adaptadorDemo() : adaptadorGoogle(await leerMapeo());
}
