import { eq } from "drizzle-orm";
import type { Db } from "./index";
import * as t from "./schema";
import type { Modo } from "@/lib/entorno";
import { cifrarClave, tokenAleatorio } from "@/lib/cripto";
import type { HojaDemo } from "@/sheets/demo";

export const CLAVES_DEMO = { admin: "Admin-2027", gerente: "Gerente-2027", auxiliar: "Auxiliar-2027", profesor: "Profesor-2027" };
export const PIN_DEMO = "482715";
/** El reloj de la Demo arranca aquí. */
const DIA_DEMO = Date.parse("2027-05-25T09:00:00-05:00");
const h = (dia: string, hora = "10:30") => Date.parse(`${dia}T${hora}:00-05:00`);

export const REGLAMENTO_EJEMPLO = [
  { titulo: "Horario y asistencia", contenido: "El ingreso es de 7:30 a. m. a 7:50 a. m. Después de esa hora se registra como tardanza.\n\nLas inasistencias se justifican por escrito dentro de las 48 horas, con el sustento correspondiente." },
  { titulo: "Uniforme y presentación", contenido: "El uniforme completo se usa de lunes a viernes. El buzo del colegio se usa solo los días de Educación Física.\n\nToda prenda debe llevar el nombre del estudiante." },
  { titulo: "Convivencia y respeto", contenido: "Tratamos con respeto a compañeros, docentes y personal. No se permite ningún tipo de violencia, burla o discriminación, tampoco en redes sociales.\n\nAnte una falta, el colegio conversa con el estudiante y la familia para acordar cómo reparar el daño." },
  { titulo: "Uso de celulares", contenido: "Los celulares permanecen apagados durante las clases. Solo se usan con autorización del docente y con un fin de aprendizaje." },
  { titulo: "Evaluaciones", contenido: "Las notas van de 0 a 20. La nota mínima aprobatoria es 11.\n\nSi un estudiante falta a un examen con justificación, puede rendirlo en la fecha que indique el colegio." },
  { titulo: "Pagos y pensiones", contenido: "La pensión vence el último día de cada mes. Si una familia tiene una dificultad, puede acercarse a conversar para buscar una solución." },
  { titulo: "Comunicación con las familias", contenido: "Los avisos e incidencias se publican en este portal. Pedimos marcar «Enterado» para saber que la familia recibió la información." },
];

export const HOJA_DEMO: HojaDemo = (() => {
  const al = [
    ["Quispe Mamani Mateo", "4TO DE PRIMARIA", "A", 290], ["Quispe Mamani Valeria", "1ERO DE PRIMARIA", "A", 280],
    ["Huamán Salas Luciana", "2DO DE PRIMARIA", "B", 280], ["Torres Vega Camila", "4TO DE PRIMARIA", "A", 290], ["Paredes Ruiz Thiago", "INICIAL 5", "Única", 270],
  ] as const;
  // Meses pagados desde marzo: hoy (Demo) es fines de mayo.
  const pagados: Record<string, number> = { "Quispe Mamani Mateo": 3, "Quispe Mamani Valeria": 3, "Huamán Salas Luciana": 2, "Torres Vega Camila": 1, "Paredes Ruiz Thiago": 0 };
  return {
    anioPensiones: 2027,
    alumnos: al.map(([nombre, grado, seccion]) => ({ nombre, grado, seccion })),
    matriculas: [
      { nombre: al[0][0], grado: al[0][1], monto: 180, fecha: "2027-01-12", tipo: "Renueva" },
      { nombre: al[1][0], grado: al[1][1], monto: 180, fecha: "2027-01-12", tipo: "Alumno nuevo" },
      { nombre: al[2][0], grado: al[2][1], monto: 180, fecha: "2027-02-03", tipo: "Renueva" },
      { nombre: al[3][0], grado: al[3][1], monto: 180, fecha: "2027-02-10", tipo: "Renueva" },
    ],
    pensiones: al.flatMap(([nombre, grado, , monto]) => pagados[nombre] === 0 ? [] : Array.from({ length: 10 }, (_, i) => ({ nombre, grado, mes: i + 3, monto, pagado: i < pagados[nombre] ? monto : 0 }))),
    apoderados: [
      { alumno: al[0][0], nombre: "Rosa Mamani Flores", dni: "00000001", celular: "900000001", parentesco: "Madre" },
      { alumno: al[1][0], nombre: "Rosa Mamani Flores", dni: "00000001", celular: "900000001", parentesco: "Madre" },
      { alumno: al[2][0], nombre: "Carlos Huamán Díaz", dni: "00000002", celular: "900000002", parentesco: "Padre" },
      { alumno: al[3][0], nombre: "Miguel Torres Rojas", dni: "00000003", celular: "900000003", parentesco: "Padre" },
      { alumno: al[4][0], nombre: "Julia Ruiz Campos", dni: "00000004", celular: "900000004", parentesco: "Madre" },
    ],
  };
})();

/** Prepara una base vacía. En Real crea solo al primer Admin; en Demo, todo el colegio de ejemplo. */
export async function sembrar(db: Db, modo: Modo): Promise<void> {
  const marca = await db.query.ajustes.findFirst({ where: eq(t.ajustes.clave, "modo_base") });
  if (marca) {
    if (marca.valor !== modo) throw new Error(`Esta base de datos es del modo «${String(marca.valor)}» y la app está en modo «${modo}». Usa otra DATABASE_URL.`);
    return;
  }
  const base = Date.now();
  if (modo === "real") {
    const usuario = process.env.ADMIN_USUARIO?.trim().toLowerCase(), clave = process.env.ADMIN_CLAVE ?? "";
    if (!usuario || clave.length < 10) throw new Error("Para el primer arranque en modo real define ADMIN_USUARIO y ADMIN_CLAVE (mínimo 10 caracteres).");
    await db.batch([
      db.insert(t.usuarios).values({ id: "admin", usuario, nombre: "Administrador", rol: "admin", claveHash: await cifrarClave(clave), creado: base }),
      db.insert(t.ajustes).values({ clave: "modo_base", valor: "real" }),
    ]);
    return;
  }

  const [admin, gerente, auxiliar, profesor, pin] = await Promise.all([CLAVES_DEMO.admin, CLAVES_DEMO.gerente, CLAVES_DEMO.auxiliar, CLAVES_DEMO.profesor, PIN_DEMO].map(cifrarClave));
  const [mateo, valeria, luciana, camila, thiago] = HOJA_DEMO.alumnos.map((a, i) => ({ id: `alumno-${i + 1}`, clave: a.nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase(), ...a }));
  const cursos = ["Matemática", "Comunicación", "Ciencia y Tecnología", "Personal Social", "Inglés"].map((nombre, i) => ({ id: `curso-${i + 1}`, nombre }));
  const evaluaciones: (typeof t.evaluaciones.$inferInsert)[] = [], notas: (typeof t.notas.$inferInsert)[] = [];
  const plan = [["Bimestre 1", "practica", "Práctica 1", 1, "2027-03-26"], ["Bimestre 1", "parcial", "Examen parcial", 2, "2027-04-16"], ["Bimestre 1", "bimestral", "Examen bimestral", 3, "2027-05-07"], ["Bimestre 2", "practica", "Práctica 1", 1, "2027-05-21"]] as const;
  const libreta: [string, string, string[], number[][][]][] = [
    ["4TO DE PRIMARIA", "A", [mateo.id, camila.id], [[[17, 16, 18, 17], [12, 10, 11, 13]], [[15, 14, 16, 15], [14, 13, 15, 14]], [[18, 19, 18, 19], [11, 12, 12, 10]], [[16, 15, 17, 16], [13, 14, 13, 15]], [[13, 12, 14, 15], [16, 15, 17, 16]]]],
    ["1ERO DE PRIMARIA", "A", [valeria.id], [[[16, 17, 17, 18]], [[18, 18, 19, 19]], [[15, 16, 15, 16]], [[17, 16, 18, 17]], [[14, 15, 15, 16]]]],
    ["2DO DE PRIMARIA", "B", [luciana.id], [[[12, 13, 11, 14]], [[16, 15, 17, 16]], [[14, 13, 15, 14]], [[15, 16, 16, 17]], [[10, 9, 11, 12]]]],
  ];
  libreta.forEach(([grado, seccion, ids, porCurso], g) => porCurso.forEach((filas, c) => plan.forEach(([periodo, tipo, nombre, peso, fecha], e) => {
    const id = `eval-${g}-${c}-${e}`;
    evaluaciones.push({ id, cursoId: cursos[c].id, grado, seccion, periodo, tipo, nombre, peso, fecha });
    ids.forEach((alumnoId, i) => notas.push({ evaluacionId: id, alumnoId, nota: filas[i][e] }));
  })));

  await db.batch([
    db.insert(t.ajustes).values([
      { clave: "modo_base", valor: "demo" }, { clave: "demo_desfase", valor: DIA_DEMO - base }, { clave: "demo_secreto", valor: tokenAleatorio() }, { clave: "demo_hoja", valor: HOJA_DEMO },
      { clave: "general", valor: { telefono: "900 000 000" } },
    ]),
    db.insert(t.usuarios).values([
      { id: "u-admin", usuario: "admin", nombre: "Dirección", rol: "admin", claveHash: admin, creado: base },
      { id: "u-gerente", usuario: "gerente", nombre: "Elena Campos", rol: "gerente", claveHash: gerente, creado: base },
      { id: "u-auxiliar", usuario: "auxiliar", nombre: "Pedro Luna", rol: "auxiliar", claveHash: auxiliar, creado: base },
      { id: "u-profesor", usuario: "profesor", nombre: "Ana Ríos", rol: "profesor", claveHash: profesor, creado: base },
    ]),
    db.insert(t.alumnos).values([mateo, valeria, luciana, camila, thiago]),
    db.insert(t.apoderados).values([
      { id: "ap-rosa", nombre: "Rosa Mamani Flores", dni: "00000001", celular: "900000001", parentesco: "Madre", pinHash: pin, activado: base },
      { id: "ap-carlos", nombre: "Carlos Huamán Díaz", dni: "00000002", celular: "900000002", parentesco: "Padre" },
      { id: "ap-miguel", nombre: "Miguel Torres Rojas", dni: "00000003", celular: "900000003", parentesco: "Padre", pinHash: pin, activado: base },
      { id: "ap-julia", nombre: "Julia Ruiz Campos", dni: "00000004", celular: "900000004", parentesco: "Madre" },
    ]),
    db.insert(t.vinculos).values([
      { apoderadoId: "ap-rosa", alumnoId: mateo.id }, { apoderadoId: "ap-rosa", alumnoId: valeria.id }, { apoderadoId: "ap-carlos", alumnoId: luciana.id },
      { apoderadoId: "ap-miguel", alumnoId: camila.id }, { apoderadoId: "ap-julia", alumnoId: thiago.id },
    ]),
    db.insert(t.codigosQr).values([
      { id: "demo-usado-rosa", apoderadoId: "ap-rosa", codigoHash: "demo-1", estado: "usado", creado: base, creadoPor: "Elena Campos", expira: base, usado: base },
      { id: "demo-usado-miguel", apoderadoId: "ap-miguel", codigoHash: "demo-2", estado: "usado", creado: base, creadoPor: "Elena Campos", expira: base, usado: base },
    ]),
    db.insert(t.cursos).values(cursos),
    db.insert(t.asignaciones).values([{ id: "asig-1", profesorId: "u-profesor", cursoId: "curso-1", grado: "4TO DE PRIMARIA", seccion: "A" }, { id: "asig-2", profesorId: "u-profesor", cursoId: "curso-3", grado: "4TO DE PRIMARIA", seccion: "A" }]),
    db.insert(t.evaluaciones).values(evaluaciones),
    db.insert(t.notas).values(notas),
    db.insert(t.incidencias).values([
      { id: "inc-1", alumnoId: mateo.id, fecha: "2027-05-20", categoria: "Participación", nivel: "informativo", descripcion: "Mateo representó a su salón en la feria de ciencias y explicó muy bien su proyecto.", accion: "Se le felicitó delante de sus compañeros.", autorId: "u-gerente", autorNombre: "Elena Campos", autorRol: "gerente", creada: h("2027-05-20") },
      { id: "inc-2", alumnoId: camila.id, fecha: "2027-05-18", categoria: "Tardanza", nivel: "leve", descripcion: "Camila llegó tarde por tercera vez en el mes (8:10 a. m.).", accion: "Se acordó con ella salir de casa 15 minutos antes.", autorId: "u-auxiliar", autorNombre: "Pedro Luna", autorRol: "auxiliar", creada: h("2027-05-18", "08:20") },
      { id: "inc-3", alumnoId: luciana.id, fecha: "2027-05-14", categoria: "Convivencia", nivel: "moderado", descripcion: "Luciana tuvo una discusión con una compañera durante el recreo.", accion: "Ambas conversaron con tutoría y se pidieron disculpas. Se hará seguimiento por dos semanas.", autorId: "u-gerente", autorNombre: "Elena Campos", autorRol: "gerente", creada: h("2027-05-14", "13:15") },
    ]),
    db.insert(t.avisos).values([
      { id: "av-1", titulo: "Reunión de padres", cuerpo: "Los esperamos el viernes 28 de mayo a las 6:00 p. m. para entregar las libretas del primer bimestre.", grado: "", publicado: h("2027-05-21"), autorNombre: "Elena Campos" },
      { id: "av-2", titulo: "Visita al museo", cuerpo: "4to de primaria visita el museo el martes 1 de junio. Traer la autorización firmada.", grado: "4TO DE PRIMARIA", publicado: h("2027-05-24"), autorNombre: "Elena Campos" },
    ]),
    db.insert(t.reglamentos).values({ id: "reg-1", version: 1, titulo: "Reglamento interno 2027", secciones: REGLAMENTO_EJEMPLO, publicado: h("2027-02-15"), publicadoPor: "Dirección" }),
    db.insert(t.aceptaciones).values({ reglamentoId: "reg-1", apoderadoId: "ap-rosa", aceptado: h("2027-03-02", "19:40") }),
    db.insert(t.auditoria).values([
      { momento: h("2027-02-15"), actor: "Dirección", rol: "admin", accion: "Publicó el reglamento", detalle: "Reglamento interno 2027, versión 1" },
      { momento: h("2027-05-20"), actor: "Elena Campos", rol: "gerente", accion: "Registró incidencia", detalle: "Quispe Mamani Mateo · Participación (informativo)" },
    ]),
  ]);
}
