"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import * as t from "@/db/schema";
import { campo, correr, type Estado } from "@/lib/accion";
import { guardarValor, leerAjustes, type Ajustes } from "@/lib/ajustes";
import { auditar } from "@/lib/auditoria";
import { cifrarClave, claveCorrecta, nuevoId } from "@/lib/cripto";
import { alumnosDelProfesor, listaDeAsignacion } from "@/lib/docente";
import { esDemo } from "@/lib/entorno";
import { Aviso } from "@/lib/errores";
import { frenar, soltar } from "@/lib/freno";
import { PERIODOS, TIPOS, type TipoEvaluacion } from "@/lib/notas";
import { reglamentoVigente } from "@/lib/padre";
import { LIMITE, NOMBRE_ROL, type Permiso, type Rol } from "@/lib/permisos";
import { emitirQr, qrVigente, revocarAcceso } from "@/lib/qr";
import { ahora, hoy } from "@/lib/reloj";
import { abrirSesion, cerrarSesion, exigir, ip, tiene } from "@/lib/sesion";
import { guardarHojaDemo, leerHojaDemo } from "@/sheets/demo";
import { leerMapeo, sheetsAdapter } from "@/sheets/sheetsAdapter";
import { primeraLectura, sincronizar } from "@/sheets/sincronizar";

const refrescar = () => revalidatePath("/", "layout");
const si = (fd: FormData, k: string) => fd.get(k) === "on";

// ---------- Ingreso ----------
export async function entrarPersonal(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const usuario = campo(fd, "usuario").toLowerCase().slice(0, 60), origen = await ip();
    await frenar(`personal-ip:${origen}`, 40);
    await frenar(`personal:${usuario}`, 6);
    const u = await (await getDb()).query.usuarios.findFirst({ where: eq(t.usuarios.usuario, usuario) });
    if (!(await claveCorrecta(String(fd.get("clave") ?? "").slice(0, 200), u?.claveHash)) || !u?.activo) throw new Aviso("El usuario o la clave no son correctos.");
    if (u.rol === "profesor" && !(await leerAjustes()).moduloProfesores) throw new Aviso("El módulo de profesores todavía no está activado.");
    await soltar(`personal:${usuario}`);
    await primeraLectura();
    await abrirSesion("personal", u.id);
    redirect("/panel");
  });
}
export async function salirPersonal() {
  await cerrarSesion("personal");
  redirect("/ingresar");
}

// ---------- Hoja de cálculo ----------
export async function sincronizarAhora(_: Estado): Promise<Estado> {
  return correr(async () => {
    const e = await sincronizar(await exigir("sync.ejecutar"));
    refrescar();
    if (e.error) throw new Aviso(e.error);
    return `Listo: ${e.alumnos} alumnos y ${e.matriculas} matrículas pagadas.`;
  });
}
const lista = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

export async function guardarMapeo(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("admin");
    const c = (k: string) => campo(fd, k).slice(0, 100);
    const pestanas = lista(campo(fd, "g_pestanas")), anio = Number(c("g_anio"));
    if (!pestanas.length || !c("g_colAlumno") || !c("g_colPension") || !c("m_pestana") || !c("m_colAlumno")) throw new Aviso("Faltan pestañas o columnas obligatorias.");
    if (!Number.isInteger(anio) || anio < 2025 || anio > 2100) throw new Aviso("Revisa el año de las pensiones.");
    if (!c("m_colConcepto") && !c("m_colEstado")) throw new Aviso("Indica la columna de concepto o la de estado de la matrícula.");
    if (c("m_colConcepto") && !c("m_textoConcepto")) throw new Aviso("Escribe el texto que identifica la matrícula 2027.");
    await guardarValor("mapeo", {
      grados: { pestanas, colAlumno: c("g_colAlumno"), colPension: c("g_colPension"), colSeccion: c("g_colSeccion"), anio },
      matricula: { pestana: c("m_pestana"), colAlumno: c("m_colAlumno"), colGrado: c("m_colGrado"), colMonto: c("m_colMonto"), colFecha: c("m_colFecha"), colConcepto: c("m_colConcepto"), textoConcepto: c("m_textoConcepto"), colEstado: c("m_colEstado"), textoPagado: c("m_textoPagado") },
      apoderados: { pestana: c("a_pestana"), colAlumno: c("a_colAlumno"), colApoderado: c("a_colApoderado"), colDni: c("a_colDni"), colCelular: c("a_colCelular"), colParentesco: c("a_colParentesco") },
    });
    await auditar(p, "Cambió la conexión con la hoja", "Pestañas y columnas");
    refrescar();
    return "Guardado. Usa «Probar conexión» antes de sincronizar.";
  });
}
export async function probarConexion(_: Estado): Promise<Estado> {
  return correr(async () => {
    await exigir("admin");
    await leerMapeo();
    let d;
    try { d = await (await sheetsAdapter()).leer(); } catch (e) { throw new Aviso((e as Error).message); }
    return `Conexión correcta: ${d.alumnos.length} alumnos, ${d.matriculas.length} pagos de matrícula 2027 y ${d.apoderados.length} apoderados. No se guardó nada.`;
  });
}
/** Demo: hace de «alguien anotó el pago en Google Sheets». */
export async function editarHojaDemo(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    await exigir("admin");
    if (!esDemo()) throw new Aviso("Solo existe en modo Demo.");
    const h = await leerHojaDemo();
    const matriculas = h.alumnos.flatMap((a, i) => {
      if (!si(fd, `mat_${i}`)) return [];
      return [h.matriculas.find((m) => m.nombre === a.nombre) ?? { nombre: a.nombre, grado: a.grado, monto: 180, fecha: null, tipo: "Renueva" }];
    });
    const dia = await hoy();
    const pensiones = h.alumnos.flatMap((a, i) => {
      const n = Math.min(10, Math.max(0, Number(campo(fd, `pen_${i}`)) || 0));
      if (!matriculas.some((m) => m.nombre === a.nombre)) return [];
      const monto = h.pensiones.find((p) => p.nombre === a.nombre)?.monto ?? 270;
      return Array.from({ length: 10 }, (_, k) => ({ nombre: a.nombre, grado: a.grado, mes: k + 3, monto, pagado: k < n ? monto : 0 }));
    });
    await guardarHojaDemo({ ...h, matriculas: matriculas.map((m) => ({ ...m, fecha: m.fecha ?? dia })), pensiones });
    refrescar();
    return "Hoja de ejemplo guardada. Ahora pulsa «Sincronizar ahora».";
  });
}

// ---------- Matrícula y accesos QR ----------
export async function validarMatricula(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("qr.desbloquear"), db = await getDb();
    const al = await db.query.alumnos.findFirst({ where: eq(t.alumnos.id, campo(fd, "alumno")) });
    if (!al) throw new Aviso("No encontré al alumno.");
    const manual = campo(fd, "manual") === "si", motivo = campo(fd, "motivo").slice(0, 200);
    if (manual && motivo.length < 4) throw new Aviso("Escribe el motivo, por ejemplo: «Pagó en efectivo, recibo 123».");
    const set = { manual, manualPor: manual ? p.nombre : null, manualMotivo: manual ? motivo : null, manualEn: manual ? Date.now() : null };
    await db.insert(t.matriculas).values({ alumnoId: al.id, ...set }).onConflictDoUpdate({ target: t.matriculas.alumnoId, set });
    await auditar(p, manual ? "Validó matrícula a mano" : "Quitó la validación manual", `${al.nombre}${manual ? ` · ${motivo}` : ""}`);
    refrescar();
    return manual ? "Matrícula validada. Ya se puede generar el QR." : "Validación quitada. Vuelve a mandar lo que diga la hoja.";
  });
}
export async function generarQr(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const r = await emitirQr(campo(fd, "apoderado"), await exigir("qr.emitir"));
    refrescar();
    return { ok: "QR generado. Ya puedes ver la tarjeta.", ...(r.pin ? { pin: r.pin } : {}) };
  });
}
export async function revocarQr(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("qr.revocar"), id = campo(fd, "apoderado"), nuevo = campo(fd, "nuevo") === "si";
    await revocarAcceso(id, p, nuevo ? "para generar uno nuevo" : "");
    const r = nuevo ? await emitirQr(id, p) : null;
    refrescar();
    return { ok: nuevo ? "El anterior ya no sirve. El QR nuevo está listo." : "Acceso revocado. El padre ya no puede entrar.", ...(r?.pin ? { pin: r.pin } : {}) };
  });
}

// ---------- Apoderados y alumnos ----------
const Apoderado = z.object({
  nombre: z.string().min(5, "Escribe el nombre completo del apoderado.").max(100),
  dni: z.string().transform((s) => s.toUpperCase().replace(/[\s.-]/g, "")).pipe(z.string().regex(/^[A-Z0-9]{8,12}$/, "El DNI debe tener 8 números (o 9 a 12 en carné de extranjería).")),
  celular: z.string().regex(/^[\d +]{0,16}$/, "Revisa el celular."),
  parentesco: z.string().max(30),
});
export async function guardarApoderado(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("apoderados.editar"), db = await getDb();
    const d = Apoderado.parse({ nombre: campo(fd, "nombre"), dni: campo(fd, "dni"), celular: campo(fd, "celular"), parentesco: campo(fd, "parentesco") });
    const al = await db.query.alumnos.findFirst({ where: eq(t.alumnos.id, campo(fd, "alumno")) });
    if (!al) throw new Aviso("No encontré al alumno.");
    const id = campo(fd, "id"), mismo = await db.query.apoderados.findFirst({ where: eq(t.apoderados.dni, d.dni) });
    if (id) {
      const previo = await db.query.apoderados.findFirst({ where: eq(t.apoderados.id, id) });
      if (!previo) throw new Aviso("No encontré a ese apoderado.");
      if (mismo && mismo.id !== id) throw new Aviso("Ese DNI ya pertenece a otro apoderado.");
      // El DNI abre la puerta del portal: cambiarlo con un acceso vigente equivale a entregarlo a otra persona.
      const qr = await qrVigente(id);
      if (previo.dni !== d.dni && qr && qr.estado !== "revocado") throw new Aviso("Para corregir el DNI primero hay que revocar su acceso.");
      await db.update(t.apoderados).set(d).where(eq(t.apoderados.id, id));
      await auditar(p, "Editó apoderado", `${d.nombre} (${al.nombre})`);
    } else {
      if (mismo) {
        // Mismo DNI = mismo apoderado con otro hijo. Darle acceso a otro menor se reserva a quien puede desbloquear.
        if (mismo.activado && !tiene(p, "qr.desbloquear")) throw new Aviso("Ese DNI ya tiene cuenta activa. Pide al Gerente que vincule al alumno.");
        const parecido = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
        if (parecido(mismo.nombre) !== parecido(d.nombre)) throw new Aviso(`Ese DNI ya está registrado a nombre de ${mismo.nombre}. Si es la misma persona, escribe el nombre igual.`);
      }
      const nuevo = mismo?.id ?? nuevoId();
      if (!mismo) await db.insert(t.apoderados).values({ id: nuevo, ...d });
      await db.insert(t.vinculos).values({ apoderadoId: nuevo, alumnoId: al.id }).onConflictDoNothing();
      await auditar(p, "Vinculó apoderado", `${d.nombre} con ${al.nombre}`);
    }
    refrescar();
    return "Apoderado guardado.";
  });
}
export async function desvincular(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("qr.revocar"), db = await getDb();
    const r = await db.delete(t.vinculos).where(and(eq(t.vinculos.apoderadoId, campo(fd, "apoderado")), eq(t.vinculos.alumnoId, campo(fd, "alumno")))).returning();
    if (!r.length) throw new Aviso("Ese vínculo ya no existe.");
    const [a, b] = [await db.query.apoderados.findFirst({ where: eq(t.apoderados.id, r[0].apoderadoId) }), await db.query.alumnos.findFirst({ where: eq(t.alumnos.id, r[0].alumnoId) })];
    await auditar(p, "Desvinculó apoderado", `${a?.nombre} de ${b?.nombre}`);
    refrescar();
    return "Vínculo quitado.";
  });
}
export async function corregirGrado(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("apoderados.editar"), grado = campo(fd, "grado").slice(0, 60);
    const [a] = await (await getDb()).update(t.alumnos).set({ gradoManual: grado || null }).where(eq(t.alumnos.id, campo(fd, "alumno"))).returning();
    if (!a) throw new Aviso("No encontré al alumno.");
    await auditar(p, "Cambió el grado 2027", `${a.nombre}: ${grado || `${a.grado} (según la hoja)`}`);
    refrescar();
    return "Grado guardado.";
  });
}

// ---------- Incidencias ----------
const Incidencia = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Elige la fecha."),
  categoria: z.string().min(3, "Elige la categoría.").max(60),
  nivel: z.enum(["informativo", "leve", "moderado", "grave"], { message: "Elige el nivel." }),
  descripcion: z.string().min(10, "Describe lo ocurrido con un poco más de detalle.").max(3000),
  accion: z.string().max(2000),
});
export async function guardarIncidencia(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("incidencias.crear"), db = await getDb();
    const d = Incidencia.parse({ fecha: campo(fd, "fecha"), categoria: campo(fd, "categoria"), nivel: campo(fd, "nivel"), descripcion: campo(fd, "descripcion"), accion: campo(fd, "accion") });
    if (d.fecha > (await hoy())) throw new Aviso("La fecha no puede ser futura.");
    const serio = (n: string) => n === "moderado" || n === "grave";
    if (serio(d.nivel) && !tiene(p, "incidencias.graves")) throw new Aviso("Tu cuenta solo puede registrar incidencias informativas y leves.");
    const id = campo(fd, "id");
    if (id) {
      const x = await db.query.incidencias.findFirst({ where: eq(t.incidencias.id, id) });
      if (!x) throw new Aviso("No encontré la incidencia.");
      if (x.autorId !== p.id && !tiene(p, "incidencias.editar")) throw new Aviso("Solo puedes editar las incidencias que registraste tú.");
      if (serio(x.nivel) && !tiene(p, "incidencias.graves")) throw new Aviso("No puedes cambiar una incidencia de este nivel.");
      await db.update(t.incidencias).set({ ...d, version: x.version + 1, editada: await ahora() }).where(and(eq(t.incidencias.id, id), eq(t.incidencias.version, x.version)));
      const al = await db.query.alumnos.findFirst({ where: eq(t.alumnos.id, x.alumnoId) });
      await auditar(p, "Editó incidencia", `${al?.nombre} · antes: ${x.fecha}, ${x.categoria}, ${x.nivel}: «${x.descripcion}»${x.accion ? ` / «${x.accion}»` : ""}`);
      refrescar();
      return "Cambios guardados. El padre deberá marcar «Enterado» otra vez.";
    }
    const al = await db.query.alumnos.findFirst({ where: eq(t.alumnos.id, campo(fd, "alumno")) });
    if (!al) throw new Aviso("Elige al alumno.");
    if (p.rol === "profesor" && !(await alumnosDelProfesor(p.id)).some((a) => a.id === al.id)) throw new Aviso("Ese alumno no está en tus cursos.");
    await db.insert(t.incidencias).values({ id: nuevoId(), alumnoId: al.id, ...d, autorId: p.id, autorNombre: p.nombre, autorRol: p.rol, creada: await ahora() });
    await auditar(p, "Registró incidencia", `${al.nombre} · ${d.categoria} (${d.nivel})`);
    refrescar();
    return "Incidencia registrada.";
  });
}

// ---------- Avisos y reglamento ----------
export async function publicarAviso(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("avisos.gestionar"), titulo = campo(fd, "titulo").slice(0, 120), cuerpo = campo(fd, "cuerpo").slice(0, 3000);
    if (titulo.length < 3 || cuerpo.length < 5) throw new Aviso("Escribe el título y el mensaje.");
    await (await getDb()).insert(t.avisos).values({ id: nuevoId(), titulo, cuerpo, grado: campo(fd, "grado").slice(0, 60), publicado: await ahora(), autorNombre: p.nombre });
    await auditar(p, "Publicó aviso", titulo);
    refrescar();
    return "Aviso publicado.";
  });
}
export async function borrarAviso(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("avisos.gestionar");
    const [a] = await (await getDb()).delete(t.avisos).where(eq(t.avisos.id, campo(fd, "id"))).returning();
    if (a) await auditar(p, "Borró aviso", a.titulo);
    refrescar();
  });
}
export async function publicarReglamento(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("reglamento.gestionar");
    const titulos = fd.getAll("titulo_seccion").map(String), textos = fd.getAll("contenido_seccion").map(String);
    const secciones = titulos.map((x, i) => ({ titulo: x.trim(), contenido: (textos[i] ?? "").trim() })).filter((s) => s.titulo || s.contenido);
    if (secciones.some((s) => !s.titulo || !s.contenido)) throw new Aviso("Cada sección necesita título y texto.");
    const previo = await reglamentoVigente(), pdf = fd.get("pdf");
    let pdfNombre = si(fd, "quitar_pdf") ? null : (previo?.pdfNombre ?? null), pdfBase64 = pdfNombre ? (previo?.pdfBase64 ?? null) : null;
    if (pdf instanceof File && pdf.size) {
      if (pdf.size > 8 * 1024 * 1024) throw new Aviso("El PDF pesa más de 8 MB.");
      const b = Buffer.from(await pdf.arrayBuffer());
      if (b.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Aviso("Ese archivo no es un PDF.");
      pdfNombre = pdf.name.slice(0, 120); pdfBase64 = b.toString("base64");
    }
    if (!secciones.length && !pdfBase64) throw new Aviso("Agrega al menos una sección o un PDF.");
    const version = (previo?.version ?? 0) + 1, titulo = campo(fd, "titulo").slice(0, 120) || "Reglamento interno 2027";
    await (await getDb()).insert(t.reglamentos).values({ id: nuevoId(), version, titulo, secciones, pdfNombre, pdfBase64, publicado: await ahora(), publicadoPor: p.nombre });
    await auditar(p, "Publicó el reglamento", `${titulo}, versión ${version}`);
    refrescar();
    return `Versión ${version} publicada. Los padres deberán aceptarla.`;
  });
}

// ---------- Usuarios, permisos y ajustes (solo Admin) ----------
const clave = (s: string) => { if (s.length < 10) throw new Aviso("La clave debe tener al menos 10 caracteres."); return cifrarClave(s); };

export async function guardarUsuario(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("admin"), db = await getDb();
    const id = campo(fd, "id"), nombre = campo(fd, "nombre").slice(0, 80), rol = campo(fd, "rol") as Rol, nueva = String(fd.get("clave") ?? "").slice(0, 200);
    if (nombre.length < 3) throw new Aviso("Escribe el nombre.");
    if (!["admin", "gerente", "auxiliar", "profesor"].includes(rol)) throw new Aviso("Elige el rol.");
    if (id) {
      const activo = si(fd, "activo");
      if (id === p.id && (rol !== "admin" || !activo)) throw new Aviso("No puedes quitarte a ti mismo el acceso de Admin.");
      const [u] = await db.update(t.usuarios).set({ nombre, rol, activo, ...(nueva ? { claveHash: await clave(nueva) } : {}) }).where(eq(t.usuarios.id, id)).returning();
      if (!u) throw new Aviso("No encontré al usuario.");
      if (!activo || (nueva && id !== p.id)) await db.delete(t.sesiones).where(eq(t.sesiones.usuarioId, id));
      await auditar(p, "Editó usuario", `${u.usuario} · ${NOMBRE_ROL[rol]} · ${activo ? "activo" : "bloqueado"}${nueva ? " · clave nueva" : ""}`);
    } else {
      const usuario = campo(fd, "usuario").toLowerCase();
      if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) throw new Aviso("El usuario lleva de 3 a 40 letras o números, sin espacios.");
      if (await db.query.usuarios.findFirst({ where: eq(t.usuarios.usuario, usuario) })) throw new Aviso("Ese usuario ya existe.");
      await db.insert(t.usuarios).values({ id: nuevoId(), usuario, nombre, rol, claveHash: await clave(nueva), creado: Date.now() });
      await auditar(p, "Creó usuario", `${usuario} · ${NOMBRE_ROL[rol]}`);
    }
    refrescar();
    return "Usuario guardado.";
  });
}
export async function guardarPermisos(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("admin"), rol = campo(fd, "rol") as Exclude<Rol, "admin">;
    if (!LIMITE[rol]) throw new Aviso("Rol no válido.");
    const filas = LIMITE[rol].map((permiso: Permiso) => ({ rol, permiso, permitido: si(fd, permiso) })), db = await getDb();
    await db.batch([db.delete(t.permisosRol).where(eq(t.permisosRol.rol, rol)), db.insert(t.permisosRol).values(filas)]);
    await auditar(p, "Cambió permisos", `${NOMBRE_ROL[rol]}: ${filas.filter((f) => f.permitido).map((f) => f.permiso).join(", ") || "ninguno"}`);
    refrescar();
    return "Permisos guardados. Ya están activos.";
  });
}
export async function guardarAjustes(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("admin"), antes = await leerAjustes();
    const n = (k: string, min: number, max: number, nombre: string) => { const v = Number(campo(fd, k)); if (campo(fd, k) === "" || !Number.isFinite(v) || v < min || v > max) throw new Aviso(`${nombre}: escribe un número entre ${min} y ${max}.`); return v; };
    const a: Ajustes = {
      colegio: campo(fd, "colegio").slice(0, 80) || "Mi Colegio", telefono: campo(fd, "telefono").slice(0, 30),
      diaVencimiento: Math.round(n("diaVencimiento", 0, 31, "Día de vencimiento")), diasProximo: Math.round(n("diasProximo", 0, 30, "Días de anticipación")), diasTolerancia: Math.round(n("diasTolerancia", 0, 60, "Días de tolerancia")),
      montoMatricula: n("montoMatricula", 0, 10_000, "Monto de matrícula"),
      mostrarEstado: si(fd, "mostrarEstado"), mostrarCronograma: si(fd, "mostrarCronograma"), mostrarMontos: si(fd, "mostrarMontos"), mostrarAvisoDeuda: si(fd, "mostrarAvisoDeuda"),
      mensajeDeuda: campo(fd, "mensajeDeuda").slice(0, 500) || antes.mensajeDeuda, ocultarNotasConDeuda: si(fd, "ocultarNotasConDeuda"),
      activacion: campo(fd, "activacion") === "pin" ? "pin" : "dni", qrDias: Math.round(n("qrDias", 1, 365, "Días de vigencia del QR")),
      syncMinutos: Math.round(n("syncMinutos", 2, 1440, "Minutos entre lecturas")), notaMinima: n("notaMinima", 0, 20, "Nota mínima"), moduloProfesores: si(fd, "moduloProfesores"),
    };
    await guardarValor("general", a);
    const cambios = (Object.keys(a) as (keyof Ajustes)[]).filter((k) => a[k] !== antes[k]);
    if (cambios.length) await auditar(p, "Cambió ajustes", cambios.map((k) => `${k}: ${a[k] === true ? "sí" : a[k] === false ? "no" : a[k]}`).join(" · "));
    refrescar();
    return "Ajustes guardados.";
  });
}

// ---------- Profesores (Fase 2) ----------
async function moduloActivo() { if (!(await leerAjustes()).moduloProfesores) throw new Aviso("El módulo de profesores está apagado."); }

export async function crearCurso(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("admin"), nombre = campo(fd, "nombre").slice(0, 60);
    if (nombre.length < 2) throw new Aviso("Escribe el nombre del curso.");
    const r = await (await getDb()).insert(t.cursos).values({ id: nuevoId(), nombre }).onConflictDoNothing().returning();
    if (!r.length) throw new Aviso("Ese curso ya existe.");
    await auditar(p, "Creó curso", nombre);
    refrescar();
    return "Curso creado.";
  });
}
export async function asignarProfesor(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("admin"), db = await getDb();
    const prof = await db.query.usuarios.findFirst({ where: and(eq(t.usuarios.id, campo(fd, "profesor")), eq(t.usuarios.rol, "profesor")) });
    const curso = await db.query.cursos.findFirst({ where: eq(t.cursos.id, campo(fd, "curso")) }), grado = campo(fd, "grado").slice(0, 60), seccion = campo(fd, "seccion").slice(0, 20);
    if (!prof || !curso || !grado) throw new Aviso("Elige profesor, curso y grado.");
    await db.insert(t.asignaciones).values({ id: nuevoId(), profesorId: prof.id, cursoId: curso.id, grado, seccion }).onConflictDoNothing();
    await auditar(p, "Asignó profesor", `${prof.nombre}: ${curso.nombre}, ${grado} ${seccion}`);
    refrescar();
    return "Asignación guardada.";
  });
}
export async function quitarAsignacion(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const p = await exigir("admin");
    const r = await (await getDb()).delete(t.asignaciones).where(eq(t.asignaciones.id, campo(fd, "id"))).returning();
    if (r.length) await auditar(p, "Quitó asignación", `${r[0].grado} ${r[0].seccion}`);
    refrescar();
  });
}
/** Comprueba que la asignación sea de este profesor. Todo registro de notas pasa por aquí. */
async function miAsignacion(id: string) {
  await moduloActivo();
  const p = await exigir("notas.registrar");
  const a = await (await getDb()).query.asignaciones.findFirst({ where: and(eq(t.asignaciones.id, id), ...(p.rol === "admin" ? [] : [eq(t.asignaciones.profesorId, p.id)])) });
  if (!a) throw new Aviso("Ese curso no está asignado a tu cuenta.");
  return { p, a };
}
export async function crearEvaluacion(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const { p, a } = await miAsignacion(campo(fd, "asignacion"));
    const tipo = campo(fd, "tipo") as TipoEvaluacion, periodo = campo(fd, "periodo"), nombre = campo(fd, "nombre").slice(0, 80), peso = Number(campo(fd, "peso")), fecha = campo(fd, "fecha");
    if (!(tipo in TIPOS) || !PERIODOS.includes(periodo) || nombre.length < 2 || !(peso > 0 && peso <= 10) || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Aviso("Completa todos los datos de la evaluación.");
    await (await getDb()).insert(t.evaluaciones).values({ id: nuevoId(), cursoId: a.cursoId, grado: a.grado, seccion: a.seccion, periodo, tipo, nombre, peso, fecha });
    await auditar(p, "Creó evaluación", `${nombre}, ${a.grado} ${a.seccion}`);
    refrescar();
    return "Evaluación creada. Ya puedes poner las notas.";
  });
}
export async function guardarNotas(_: Estado, fd: FormData): Promise<Estado> {
  return correr(async () => {
    const { p, a } = await miAsignacion(campo(fd, "asignacion")), db = await getDb();
    const ev = await db.query.evaluaciones.findFirst({ where: and(eq(t.evaluaciones.id, campo(fd, "evaluacion")), eq(t.evaluaciones.cursoId, a.cursoId), eq(t.evaluaciones.grado, a.grado), eq(t.evaluaciones.seccion, a.seccion)) });
    if (!ev) throw new Aviso("No encontré la evaluación.");
    const poner: { evaluacionId: string; alumnoId: string; nota: number }[] = [], quitar: string[] = [];
    for (const al of await listaDeAsignacion(a)) { // solo sus alumnos; cualquier otro id enviado se ignora
      const v = campo(fd, `n_${al.id}`).replace(",", ".");
      if (v === "") { quitar.push(al.id); continue; }
      const nota = Number(v);
      if (!Number.isFinite(nota) || nota < 0 || nota > 20) throw new Aviso(`${al.nombre}: la nota va de 0 a 20.`);
      poner.push({ evaluacionId: ev.id, alumnoId: al.id, nota: Math.round(nota * 10) / 10 });
    }
    for (const n of poner) await db.insert(t.notas).values(n).onConflictDoUpdate({ target: [t.notas.evaluacionId, t.notas.alumnoId], set: { nota: n.nota } });
    if (quitar.length) await db.delete(t.notas).where(and(eq(t.notas.evaluacionId, ev.id), inArray(t.notas.alumnoId, quitar)));
    await auditar(p, "Registró notas", `${ev.nombre}, ${a.grado} ${a.seccion}: ${poner.length} notas`);
    refrescar();
    return "Notas guardadas. Los padres ya pueden verlas.";
  });
}
