import type { Ajustes } from "./ajustes";
import { diasEntre } from "./reloj";

export type EstadoPension = "pagada" | "porVencer" | "vencida" | "pendiente";
export type Cuota = { anio: number; mes: number; vence: string; monto: number; pagado: number; saldo: number; estado: EstadoPension };
export type EstadoPago = "alDia" | "porVencer" | "deuda";
export const TEXTO_PAGO: Record<EstadoPago, string> = { alDia: "Al día", porVencer: "Próximo a vencer", deuda: "Con deuda pendiente" };
export const TEXTO_CUOTA: Record<EstadoPension, string> = { pagada: "Pagada", porVencer: "Por vencer", vencida: "Vencida", pendiente: "Más adelante" };

export function vencimiento(anio: number, mes: number, dia: number): string {
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return `${anio}-${String(mes).padStart(2, "0")}-${String(dia ? Math.min(dia, ultimo) : ultimo).padStart(2, "0")}`;
}

export function cronograma(filas: { anio: number; mes: number; monto: number; pagado: number }[], hoy: string, a: Pick<Ajustes, "diaVencimiento" | "diasProximo" | "diasTolerancia">): Cuota[] {
  return [...filas].sort((x, y) => x.anio - y.anio || x.mes - y.mes).map((f) => {
    const vence = vencimiento(f.anio, f.mes, a.diaVencimiento);
    const saldo = Math.max(0, Math.round((f.monto - f.pagado) * 100) / 100);
    const faltan = diasEntre(hoy, vence);
    const estado = saldo === 0 ? "pagada" : faltan < -a.diasTolerancia ? "vencida" : faltan <= a.diasProximo ? "porVencer" : "pendiente";
    return { ...f, vence, saldo, estado };
  });
}
export function resumenPago(cuotas: Cuota[]): { estado: EstadoPago; vencido: number; siguiente: Cuota | undefined } {
  const vencidas = cuotas.filter((c) => c.estado === "vencida");
  return {
    estado: vencidas.length ? "deuda" : cuotas.some((c) => c.estado === "porVencer") ? "porVencer" : "alDia",
    vencido: vencidas.reduce((s, c) => s + c.saldo, 0),
    siguiente: cuotas.find((c) => c.estado === "porVencer" || c.estado === "pendiente"),
  };
}
export const matriculaPagada = (m: { estadoHoja: string; manual: boolean } | null | undefined) => Boolean(m && (m.manual || m.estadoHoja === "pagada"));
