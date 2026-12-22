import { eq } from "drizzle-orm";
import { getDb, type Db } from "@/db";
import { ajustes } from "@/db/schema";
import { esDemo } from "./entorno";

export type Ajustes = {
  colegio: string;
  telefono: string;
  /** Día del mes en que vence la pensión; 0 = último día. */
  diaVencimiento: number;
  diasProximo: number;
  diasTolerancia: number;
  /** Mínimo para dar la matrícula por pagada; 0 = cualquier monto. */
  montoMatricula: number;
  mostrarEstado: boolean;
  mostrarCronograma: boolean;
  mostrarMontos: boolean;
  mostrarAvisoDeuda: boolean;
  mensajeDeuda: string;
  /** Apagado de fábrica: solo el Admin puede ocultar notas a quien debe. */
  ocultarNotasConDeuda: boolean;
  activacion: "dni" | "pin";
  qrDias: number;
  syncMinutos: number;
  notaMinima: number;
  moduloProfesores: boolean;
};

export const AJUSTES_INICIALES: Ajustes = {
  colegio: "Mi Colegio",
  telefono: "",
  diaVencimiento: 0,
  diasProximo: 7,
  diasTolerancia: 0,
  montoMatricula: 0,
  mostrarEstado: true,
  mostrarCronograma: true,
  mostrarMontos: true,
  mostrarAvisoDeuda: true,
  mensajeDeuda: "Tienes una pensión pendiente. Si ya pagaste, no te preocupes: puede tardar en actualizarse. Si necesitas ayuda, conversa con el colegio.",
  ocultarNotasConDeuda: false,
  activacion: "dni",
  qrDias: 30,
  syncMinutos: 10,
  notaMinima: 11,
  moduloProfesores: false,
};

export async function leerValor<T>(clave: string, db?: Db): Promise<T | undefined> {
  const fila = await (db ?? (await getDb())).query.ajustes.findFirst({ where: eq(ajustes.clave, clave) });
  return fila?.valor as T | undefined;
}
export async function guardarValor(clave: string, valor: unknown, db?: Db): Promise<void> {
  await (db ?? (await getDb())).insert(ajustes).values({ clave, valor }).onConflictDoUpdate({ target: ajustes.clave, set: { valor } });
}

export async function leerAjustes(): Promise<Ajustes> {
  const deEntorno = process.env.NOMBRE_COLEGIO?.trim();
  return { ...AJUSTES_INICIALES, ...(deEntorno ? { colegio: deEntorno } : {}), ...(await leerValor<Partial<Ajustes>>("general")) };
}

/** Clave con la que se firman los QR. En real es obligatoria y vive solo en el servidor. */
export async function secreto(): Promise<string> {
  const s = process.env.APP_SECRET?.trim();
  if (s && s.length >= 32) return s;
  if (!esDemo()) throw new Error("Falta APP_SECRET (mínimo 32 caracteres) en las variables de entorno.");
  return (await leerValor<string>("demo_secreto"))!;
}
