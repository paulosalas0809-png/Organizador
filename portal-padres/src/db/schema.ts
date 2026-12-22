import { sqliteTable, text, integer, real, primaryKey, uniqueIndex, index } from "drizzle-orm/sqlite-core";

// Las fechas de calendario van como texto AAAA-MM-DD; los momentos exactos, como milisegundos.

/** Personal del colegio (admin, gerente, auxiliar, profesor). Los padres viven en `apoderados`. */
export const usuarios = sqliteTable("usuarios", {
  id: text("id").primaryKey(),
  usuario: text("usuario").notNull().unique(),
  nombre: text("nombre").notNull(),
  rol: text("rol", { enum: ["admin", "gerente", "auxiliar", "profesor"] }).notNull(),
  claveHash: text("clave_hash").notNull(),
  activo: integer("activo", { mode: "boolean" }).notNull().default(true),
  creado: integer("creado").notNull(),
});

export const permisosRol = sqliteTable("permisos_rol", {
  rol: text("rol").notNull(),
  permiso: text("permiso").notNull(),
  permitido: integer("permitido", { mode: "boolean" }).notNull(),
}, (t) => [primaryKey({ columns: [t.rol, t.permiso] })]);

/** `id` es la huella SHA-256 del valor de la cookie: si alguien lee la base, no obtiene sesiones válidas. */
export const sesiones = sqliteTable("sesiones", {
  id: text("id").primaryKey(),
  usuarioId: text("usuario_id").references(() => usuarios.id, { onDelete: "cascade" }),
  apoderadoId: text("apoderado_id").references(() => apoderados.id, { onDelete: "cascade" }),
  creada: integer("creada").notNull(),
  expira: integer("expira").notNull(),
}, (t) => [index("sesiones_usuario").on(t.usuarioId), index("sesiones_apoderado").on(t.apoderadoId)]);

export const alumnos = sqliteTable("alumnos", {
  id: text("id").primaryKey(),
  clave: text("clave").notNull().unique(),
  nombre: text("nombre").notNull(),
  grado: text("grado").notNull(),
  seccion: text("seccion").notNull().default(""),
  /** Grado 2027 corregido a mano; si existe, manda sobre el de la hoja. */
  gradoManual: text("grado_manual"),
  enHoja: integer("en_hoja", { mode: "boolean" }).notNull().default(true),
});

export const apoderados = sqliteTable("apoderados", {
  id: text("id").primaryKey(),
  nombre: text("nombre").notNull(),
  dni: text("dni").notNull().unique(),
  celular: text("celular").notNull().default(""),
  parentesco: text("parentesco").notNull().default(""),
  pinHash: text("pin_hash"),
  activado: integer("activado"),
  ultimoIngreso: integer("ultimo_ingreso"),
});

export const vinculos = sqliteTable("vinculos", {
  apoderadoId: text("apoderado_id").notNull().references(() => apoderados.id, { onDelete: "cascade" }),
  alumnoId: text("alumno_id").notNull().references(() => alumnos.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.apoderadoId, t.alumnoId] }), index("vinculos_alumno").on(t.alumnoId)]);

/** Copia local (caché) de lo que dice Google Sheets, más la validación manual. */
export const matriculas = sqliteTable("matriculas", {
  alumnoId: text("alumno_id").primaryKey().references(() => alumnos.id, { onDelete: "cascade" }),
  estadoHoja: text("estado_hoja", { enum: ["pagada", "parcial", "pendiente"] }).notNull().default("pendiente"),
  monto: real("monto").notNull().default(0),
  fecha: text("fecha"),
  tipo: text("tipo").notNull().default(""),
  manual: integer("manual", { mode: "boolean" }).notNull().default(false),
  manualPor: text("manual_por"),
  manualMotivo: text("manual_motivo"),
  manualEn: integer("manual_en"),
});

export const pensiones = sqliteTable("pensiones", {
  alumnoId: text("alumno_id").notNull().references(() => alumnos.id, { onDelete: "cascade" }),
  anio: integer("anio").notNull(),
  mes: integer("mes").notNull(),
  monto: real("monto").notNull(),
  pagado: real("pagado").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.alumnoId, t.anio, t.mes] })]);

/**
 * El token del QR no se guarda: se vuelve a calcular con `id` + APP_SECRET cuando el panel imprime la tarjeta.
 * Del código de respaldo solo se guarda su huella.
 */
export const codigosQr = sqliteTable("codigos_qr", {
  id: text("id").primaryKey(),
  apoderadoId: text("apoderado_id").notNull().references(() => apoderados.id, { onDelete: "cascade" }),
  codigoHash: text("codigo_hash").notNull().unique(),
  estado: text("estado", { enum: ["activo", "usado", "revocado"] }).notNull().default("activo"),
  pinHash: text("pin_hash"),
  intentos: integer("intentos").notNull().default(0),
  creado: integer("creado").notNull(),
  creadoPor: text("creado_por").notNull(),
  expira: integer("expira").notNull(),
  usado: integer("usado"),
  revocado: integer("revocado"),
}, (t) => [index("qr_apoderado").on(t.apoderadoId)]);

export const incidencias = sqliteTable("incidencias", {
  id: text("id").primaryKey(),
  alumnoId: text("alumno_id").notNull().references(() => alumnos.id, { onDelete: "cascade" }),
  fecha: text("fecha").notNull(),
  categoria: text("categoria").notNull(),
  nivel: text("nivel", { enum: ["informativo", "leve", "moderado", "grave"] }).notNull(),
  descripcion: text("descripcion").notNull(),
  accion: text("accion").notNull().default(""),
  autorId: text("autor_id").references(() => usuarios.id, { onDelete: "set null" }),
  autorNombre: text("autor_nombre").notNull(),
  autorRol: text("autor_rol").notNull(),
  /** Sube con cada edición: si cambia, el padre debe volver a marcar "Enterado". */
  version: integer("version").notNull().default(1),
  creada: integer("creada").notNull(),
  editada: integer("editada"),
}, (t) => [index("incidencias_alumno").on(t.alumnoId)]);

export const incidenciasLeidas = sqliteTable("incidencias_leidas", {
  incidenciaId: text("incidencia_id").notNull().references(() => incidencias.id, { onDelete: "cascade" }),
  apoderadoId: text("apoderado_id").notNull().references(() => apoderados.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  leida: integer("leida").notNull(),
}, (t) => [primaryKey({ columns: [t.incidenciaId, t.apoderadoId, t.version] })]);

/** Cada publicación del reglamento es una versión nueva; las aceptaciones quedan atadas a la versión leída. */
export const reglamentos = sqliteTable("reglamentos", {
  id: text("id").primaryKey(),
  version: integer("version").notNull(),
  titulo: text("titulo").notNull(),
  secciones: text("secciones", { mode: "json" }).$type<{ titulo: string; contenido: string }[]>().notNull(),
  pdfNombre: text("pdf_nombre"),
  pdfBase64: text("pdf_base64"),
  publicado: integer("publicado").notNull(),
  publicadoPor: text("publicado_por").notNull(),
});

export const aceptaciones = sqliteTable("aceptaciones", {
  reglamentoId: text("reglamento_id").notNull().references(() => reglamentos.id, { onDelete: "cascade" }),
  apoderadoId: text("apoderado_id").notNull().references(() => apoderados.id, { onDelete: "cascade" }),
  aceptado: integer("aceptado").notNull(),
}, (t) => [primaryKey({ columns: [t.reglamentoId, t.apoderadoId] })]);

export const avisos = sqliteTable("avisos", {
  id: text("id").primaryKey(),
  titulo: text("titulo").notNull(),
  cuerpo: text("cuerpo").notNull(),
  /** Vacío = para todos los grados. */
  grado: text("grado").notNull().default(""),
  publicado: integer("publicado").notNull(),
  autorNombre: text("autor_nombre").notNull(),
});

export const cursos = sqliteTable("cursos", { id: text("id").primaryKey(), nombre: text("nombre").notNull().unique() });

export const asignaciones = sqliteTable("asignaciones", {
  id: text("id").primaryKey(),
  profesorId: text("profesor_id").notNull().references(() => usuarios.id, { onDelete: "cascade" }),
  cursoId: text("curso_id").notNull().references(() => cursos.id, { onDelete: "cascade" }),
  grado: text("grado").notNull(),
  seccion: text("seccion").notNull().default(""),
}, (t) => [uniqueIndex("asignacion_unica").on(t.profesorId, t.cursoId, t.grado, t.seccion)]);

export const evaluaciones = sqliteTable("evaluaciones", {
  id: text("id").primaryKey(),
  cursoId: text("curso_id").notNull().references(() => cursos.id, { onDelete: "cascade" }),
  grado: text("grado").notNull(),
  seccion: text("seccion").notNull().default(""),
  periodo: text("periodo").notNull(),
  tipo: text("tipo", { enum: ["practica", "parcial", "bimestral", "final"] }).notNull(),
  nombre: text("nombre").notNull(),
  peso: real("peso").notNull().default(1),
  fecha: text("fecha").notNull(),
}, (t) => [index("evaluaciones_grado").on(t.grado, t.seccion)]);

export const notas = sqliteTable("notas", {
  evaluacionId: text("evaluacion_id").notNull().references(() => evaluaciones.id, { onDelete: "cascade" }),
  alumnoId: text("alumno_id").notNull().references(() => alumnos.id, { onDelete: "cascade" }),
  nota: real("nota").notNull(),
}, (t) => [primaryKey({ columns: [t.evaluacionId, t.alumnoId] }), index("notas_alumno").on(t.alumnoId)]);

export const ajustes = sqliteTable("ajustes", { clave: text("clave").primaryKey(), valor: text("valor", { mode: "json" }).notNull() });

export const auditoria = sqliteTable("auditoria", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  momento: integer("momento").notNull(),
  actor: text("actor").notNull(),
  rol: text("rol").notNull(),
  accion: text("accion").notNull(),
  detalle: text("detalle").notNull(),
}, (t) => [index("auditoria_momento").on(t.momento)]);

/** Freno a intentos repetidos de clave, PIN o código. */
export const intentos = sqliteTable("intentos", {
  clave: text("clave").primaryKey(),
  cuenta: integer("cuenta").notNull(),
  hasta: integer("hasta").notNull(),
});
