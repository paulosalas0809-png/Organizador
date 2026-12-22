export type Rol = "admin" | "gerente" | "auxiliar" | "profesor";
export const NOMBRE_ROL: Record<string, string> = { admin: "Admin", gerente: "Gerente", auxiliar: "Auxiliar", profesor: "Profesor", padre: "Apoderado", sistema: "Sistema" };

export const PERMISOS = {
  "alumnos.ver": "Ver alumnos y estado de matrícula",
  "apoderados.editar": "Registrar y corregir datos de apoderados",
  "pagos.ver": "Ver montos, pensiones y deudas",
  "reportes.ver": "Ver reportes generales",
  "qr.emitir": "Generar y descargar tarjetas QR de padres habilitados",
  "qr.desbloquear": "Validar matrícula a mano (desbloquear)",
  "qr.revocar": "Revocar o reemplazar códigos QR",
  "incidencias.crear": "Registrar incidencias informativas y leves",
  "incidencias.graves": "Registrar incidencias moderadas y graves",
  "incidencias.editar": "Editar incidencias de cualquier autor",
  "avisos.gestionar": "Publicar avisos",
  "reglamento.gestionar": "Publicar el reglamento",
  "lecturas.ver": "Ver quién confirmó lectura",
  "sync.ejecutar": "Sincronizar con Google Sheets",
  "auditoria.ver": "Ver historial de auditoría",
  "notas.registrar": "Registrar notas de alumnos asignados",
} as const;
export type Permiso = keyof typeof PERMISOS;

/** Lo que cada rol PUEDE llegar a tener. El Admin elige dentro de este límite, nunca fuera. */
export const LIMITE: Record<Exclude<Rol, "admin">, Permiso[]> = {
  gerente: ["alumnos.ver", "apoderados.editar", "pagos.ver", "reportes.ver", "qr.emitir", "qr.desbloquear", "qr.revocar", "incidencias.crear", "incidencias.graves", "incidencias.editar", "avisos.gestionar", "reglamento.gestionar", "lecturas.ver", "sync.ejecutar", "auditoria.ver"],
  auxiliar: ["alumnos.ver", "apoderados.editar", "qr.emitir", "incidencias.crear", "incidencias.graves", "avisos.gestionar", "lecturas.ver", "sync.ejecutar"],
  profesor: ["incidencias.crear", "incidencias.graves", "notas.registrar"],
};
export const DE_FABRICA: Record<Exclude<Rol, "admin">, Permiso[]> = {
  gerente: LIMITE.gerente.filter((p) => p !== "auditoria.ver"),
  auxiliar: ["alumnos.ver", "qr.emitir", "incidencias.crear"],
  profesor: ["incidencias.crear", "notas.registrar"],
};

export function permisosDe(rol: Rol, cambios: { rol: string; permiso: string; permitido: boolean }[]): Set<Permiso> {
  if (rol === "admin") return new Set(Object.keys(PERMISOS) as Permiso[]);
  const set = new Set(DE_FABRICA[rol]);
  for (const c of cambios) {
    if (c.rol !== rol || !LIMITE[rol].includes(c.permiso as Permiso)) continue;
    if (c.permitido) set.add(c.permiso as Permiso);
    else set.delete(c.permiso as Permiso);
  }
  return set;
}
