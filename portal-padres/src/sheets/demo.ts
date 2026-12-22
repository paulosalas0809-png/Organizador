import { guardarValor, leerValor } from "@/lib/ajustes";
import type { DatosHoja, SheetsAdapter } from "./tipos";

/** Una "hoja de cálculo" simulada que vive en la base Demo y se edita en Panel → Google Sheets. */
export type HojaDemo = Omit<DatosHoja, "avisos">;
export const leerHojaDemo = async () => (await leerValor<HojaDemo>("demo_hoja"))!;
export const guardarHojaDemo = (h: HojaDemo) => guardarValor("demo_hoja", h);
export const adaptadorDemo = (): SheetsAdapter => ({ nombre: "Hoja de ejemplo", leer: async () => ({ ...(await leerHojaDemo()), avisos: [] }) });
