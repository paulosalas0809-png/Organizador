CREATE TABLE `aceptaciones` (
	`reglamento_id` text NOT NULL,
	`apoderado_id` text NOT NULL,
	`aceptado` integer NOT NULL,
	PRIMARY KEY(`reglamento_id`, `apoderado_id`),
	FOREIGN KEY (`reglamento_id`) REFERENCES `reglamentos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`apoderado_id`) REFERENCES `apoderados`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `ajustes` (
	`clave` text PRIMARY KEY NOT NULL,
	`valor` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `alumnos` (
	`id` text PRIMARY KEY NOT NULL,
	`clave` text NOT NULL,
	`nombre` text NOT NULL,
	`grado` text NOT NULL,
	`seccion` text DEFAULT '' NOT NULL,
	`grado_manual` text,
	`en_hoja` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alumnos_clave_unique` ON `alumnos` (`clave`);--> statement-breakpoint
CREATE TABLE `apoderados` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`dni` text NOT NULL,
	`celular` text DEFAULT '' NOT NULL,
	`parentesco` text DEFAULT '' NOT NULL,
	`pin_hash` text,
	`activado` integer,
	`ultimo_ingreso` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `apoderados_dni_unique` ON `apoderados` (`dni`);--> statement-breakpoint
CREATE TABLE `asignaciones` (
	`id` text PRIMARY KEY NOT NULL,
	`profesor_id` text NOT NULL,
	`curso_id` text NOT NULL,
	`grado` text NOT NULL,
	`seccion` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`profesor_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`curso_id`) REFERENCES `cursos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asignacion_unica` ON `asignaciones` (`profesor_id`,`curso_id`,`grado`,`seccion`);--> statement-breakpoint
CREATE TABLE `auditoria` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`momento` integer NOT NULL,
	`actor` text NOT NULL,
	`rol` text NOT NULL,
	`accion` text NOT NULL,
	`detalle` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `auditoria_momento` ON `auditoria` (`momento`);--> statement-breakpoint
CREATE TABLE `avisos` (
	`id` text PRIMARY KEY NOT NULL,
	`titulo` text NOT NULL,
	`cuerpo` text NOT NULL,
	`grado` text DEFAULT '' NOT NULL,
	`publicado` integer NOT NULL,
	`autor_nombre` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `codigos_qr` (
	`id` text PRIMARY KEY NOT NULL,
	`apoderado_id` text NOT NULL,
	`codigo_hash` text NOT NULL,
	`estado` text DEFAULT 'activo' NOT NULL,
	`pin_hash` text,
	`intentos` integer DEFAULT 0 NOT NULL,
	`creado` integer NOT NULL,
	`creado_por` text NOT NULL,
	`expira` integer NOT NULL,
	`usado` integer,
	`revocado` integer,
	FOREIGN KEY (`apoderado_id`) REFERENCES `apoderados`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `codigos_qr_codigo_hash_unique` ON `codigos_qr` (`codigo_hash`);--> statement-breakpoint
CREATE INDEX `qr_apoderado` ON `codigos_qr` (`apoderado_id`);--> statement-breakpoint
CREATE TABLE `cursos` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cursos_nombre_unique` ON `cursos` (`nombre`);--> statement-breakpoint
CREATE TABLE `evaluaciones` (
	`id` text PRIMARY KEY NOT NULL,
	`curso_id` text NOT NULL,
	`grado` text NOT NULL,
	`seccion` text DEFAULT '' NOT NULL,
	`periodo` text NOT NULL,
	`tipo` text NOT NULL,
	`nombre` text NOT NULL,
	`peso` real DEFAULT 1 NOT NULL,
	`fecha` text NOT NULL,
	FOREIGN KEY (`curso_id`) REFERENCES `cursos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `evaluaciones_grado` ON `evaluaciones` (`grado`,`seccion`);--> statement-breakpoint
CREATE TABLE `incidencias` (
	`id` text PRIMARY KEY NOT NULL,
	`alumno_id` text NOT NULL,
	`fecha` text NOT NULL,
	`categoria` text NOT NULL,
	`nivel` text NOT NULL,
	`descripcion` text NOT NULL,
	`accion` text DEFAULT '' NOT NULL,
	`autor_id` text,
	`autor_nombre` text NOT NULL,
	`autor_rol` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`creada` integer NOT NULL,
	`editada` integer,
	FOREIGN KEY (`alumno_id`) REFERENCES `alumnos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`autor_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `incidencias_alumno` ON `incidencias` (`alumno_id`);--> statement-breakpoint
CREATE TABLE `incidencias_leidas` (
	`incidencia_id` text NOT NULL,
	`apoderado_id` text NOT NULL,
	`version` integer NOT NULL,
	`leida` integer NOT NULL,
	PRIMARY KEY(`incidencia_id`, `apoderado_id`, `version`),
	FOREIGN KEY (`incidencia_id`) REFERENCES `incidencias`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`apoderado_id`) REFERENCES `apoderados`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `intentos` (
	`clave` text PRIMARY KEY NOT NULL,
	`cuenta` integer NOT NULL,
	`hasta` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `matriculas` (
	`alumno_id` text PRIMARY KEY NOT NULL,
	`estado_hoja` text DEFAULT 'pendiente' NOT NULL,
	`monto` real DEFAULT 0 NOT NULL,
	`fecha` text,
	`tipo` text DEFAULT '' NOT NULL,
	`manual` integer DEFAULT false NOT NULL,
	`manual_por` text,
	`manual_motivo` text,
	`manual_en` integer,
	FOREIGN KEY (`alumno_id`) REFERENCES `alumnos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `notas` (
	`evaluacion_id` text NOT NULL,
	`alumno_id` text NOT NULL,
	`nota` real NOT NULL,
	PRIMARY KEY(`evaluacion_id`, `alumno_id`),
	FOREIGN KEY (`evaluacion_id`) REFERENCES `evaluaciones`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`alumno_id`) REFERENCES `alumnos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notas_alumno` ON `notas` (`alumno_id`);--> statement-breakpoint
CREATE TABLE `pensiones` (
	`alumno_id` text NOT NULL,
	`anio` integer NOT NULL,
	`mes` integer NOT NULL,
	`monto` real NOT NULL,
	`pagado` real DEFAULT 0 NOT NULL,
	PRIMARY KEY(`alumno_id`, `anio`, `mes`),
	FOREIGN KEY (`alumno_id`) REFERENCES `alumnos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `permisos_rol` (
	`rol` text NOT NULL,
	`permiso` text NOT NULL,
	`permitido` integer NOT NULL,
	PRIMARY KEY(`rol`, `permiso`)
);
--> statement-breakpoint
CREATE TABLE `reglamentos` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`titulo` text NOT NULL,
	`secciones` text NOT NULL,
	`pdf_nombre` text,
	`pdf_base64` text,
	`publicado` integer NOT NULL,
	`publicado_por` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sesiones` (
	`id` text PRIMARY KEY NOT NULL,
	`usuario_id` text,
	`apoderado_id` text,
	`creada` integer NOT NULL,
	`expira` integer NOT NULL,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`apoderado_id`) REFERENCES `apoderados`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sesiones_usuario` ON `sesiones` (`usuario_id`);--> statement-breakpoint
CREATE INDEX `sesiones_apoderado` ON `sesiones` (`apoderado_id`);--> statement-breakpoint
CREATE TABLE `usuarios` (
	`id` text PRIMARY KEY NOT NULL,
	`usuario` text NOT NULL,
	`nombre` text NOT NULL,
	`rol` text NOT NULL,
	`clave_hash` text NOT NULL,
	`activo` integer DEFAULT true NOT NULL,
	`creado` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usuarios_usuario_unique` ON `usuarios` (`usuario`);--> statement-breakpoint
CREATE TABLE `vinculos` (
	`apoderado_id` text NOT NULL,
	`alumno_id` text NOT NULL,
	PRIMARY KEY(`apoderado_id`, `alumno_id`),
	FOREIGN KEY (`apoderado_id`) REFERENCES `apoderados`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`alumno_id`) REFERENCES `alumnos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `vinculos_alumno` ON `vinculos` (`alumno_id`);