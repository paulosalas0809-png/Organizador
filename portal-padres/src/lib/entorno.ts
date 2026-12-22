export type Modo = "demo" | "real";

/** Sin configurar nada, la app arranca en Demo. Para datos reales hay que pedirlo: MODO=real. */
export function modo(): Modo {
  return process.env.MODO?.trim().toLowerCase() === "real" ? "real" : "demo";
}
export const esDemo = () => modo() === "demo";

export function urlBase(): string {
  // Un archivo distinto por modo: los usuarios y claves de prueba nunca quedan en la base real.
  return process.env.DATABASE_URL?.trim() || `file:./datos/${modo() === "demo" ? "demo" : "portal"}.db`;
}
