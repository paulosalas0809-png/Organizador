import type { DatosHoja, Mapeo } from "./tipos";

export type Celda = string | number | boolean | null | undefined;
export type Libro = Record<string, Celda[][]>;

/** Mayúsculas, sin tildes ni espacios dobles: así «Peña  Liam» y «PEÑA LIAM» son el mismo alumno. */
export const plano = (v: Celda) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
const texto = (v: Celda) => String(v ?? "").replace(/\s+/g, " ").trim();

const MES = [/^ENE/, /^FEB/, /^MAR/, /^ABR/, /^MAY/, /^JUN/, /^JUL/, /^AGO/, /^SE\w*EMBRE$/, /^OCT/, /^NOV/, /^DIC/];

export function numero(v: Celda): number {
  if (typeof v === "number") return v;
  const n = Number(texto(v).replace(/S\/\.?|\s|,/g, ""));
  return Number.isFinite(n) ? n : 0;
}
function fecha(v: Celda): string | null {
  if (typeof v === "number" && v > 30_000) return new Date(Math.round((Math.floor(v) - 25_569) * 86_400_000)).toISOString().slice(0, 10);
  const m = texto(v).match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}/.test(texto(v)) ? texto(v).slice(0, 10) : null;
}

/** Primera fila (de las 8 primeras) que tenga el título buscado. */
function cabecera(filas: Celda[][], titulo: string, pestana: string): { fila: number; col: (t: string) => number } {
  const buscar = (f: Celda[], t: string) => {
    const p = plano(t);
    if (!p) return -1;
    const exacta = f.findIndex((c) => plano(c) === p);
    return exacta >= 0 ? exacta : f.findIndex((c) => plano(c).startsWith(p));
  };
  for (let i = 0; i < Math.min(8, filas.length); i++) {
    const f = filas[i] ?? [];
    if (f.some((c) => plano(c) === plano(titulo))) return { fila: i, col: (t) => buscar(f, t) };
  }
  throw new Error(`En la pestaña «${pestana}» no encontré la columna «${titulo}».`);
}
function obligatoria(col: number, titulo: string, pestana: string): number {
  if (col < 0) throw new Error(`En la pestaña «${pestana}» no encontré la columna «${titulo}».`);
  return col;
}

/** Traduce las celdas del libro. Ante una pestaña o columna que falta se detiene: es mejor conservar la última lectura buena. */
export function leerLibro(libro: Libro, m: Mapeo): DatosHoja {
  const d: DatosHoja = { alumnos: [], matriculas: [], pensiones: [], apoderados: [], anioPensiones: m.grados.anio, avisos: [] };
  const hoja = (nombre: string) => {
    const k = Object.keys(libro).find((x) => plano(x) === plano(nombre));
    if (k === undefined) throw new Error(`No encontré la pestaña «${nombre}» en el libro.`);
    return libro[k];
  };

  for (const pestana of m.grados.pestanas) {
    const filas = hoja(pestana), grado = texto(pestana);
    const c = cabecera(filas, m.grados.colAlumno, pestana);
    const cNombre = c.col(m.grados.colAlumno), cPension = obligatoria(c.col(m.grados.colPension), m.grados.colPension, pestana);
    const cSeccion = c.col(m.grados.colSeccion);
    // Solo la primera columna de cada mes, y siempre a la derecha del nombre.
    const cMes = MES.map((r) => (filas[c.fila] ?? []).findIndex((v, i) => i > cNombre && r.test(plano(v))));
    for (const f of filas.slice(c.fila + 1)) {
      // Debajo de la lista viven otros cuadros (por ejemplo «MATRÍCULA 2027»): ahí termina.
      if (f?.some((v) => typeof v === "string" && plano(v).startsWith("MATRICULA 20"))) break;
      const nombre = texto(f?.[cNombre]);
      if (nombre.length < 3 || !/[A-Za-zÁ-ú]/.test(nombre) || plano(nombre).startsWith("TOTAL")) continue;
      d.alumnos.push({ nombre, grado, seccion: cSeccion >= 0 ? texto(f[cSeccion]) : "" });
      const monto = numero(f[cPension]);
      if (monto <= 0) continue; // sin pensión asignada no hay deuda que calcular
      cMes.forEach((col, i) => {
        if (col < 0) return;
        const v = f[col];
        if (typeof v === "string" && /[A-Za-z]/.test(v.replace(/S\//g, ""))) return; // «no asiste», «retirado»…
        d.pensiones.push({ nombre, grado, mes: i + 1, monto, pagado: Math.max(0, numero(v)) });
      });
    }
  }

  const q = m.matricula;
  const filas = hoja(q.pestana), c = cabecera(filas, q.colAlumno, q.pestana);
  const cNombre = c.col(q.colAlumno), cGrado = c.col(q.colGrado), cFecha = c.col(q.colFecha);
  const cMonto = q.colMonto ? obligatoria(c.col(q.colMonto), q.colMonto, q.pestana) : -1;
  const cConcepto = q.colConcepto ? obligatoria(c.col(q.colConcepto), q.colConcepto, q.pestana) : -1;
  const cEstado = q.colEstado ? obligatoria(c.col(q.colEstado), q.colEstado, q.pestana) : -1;
  if (cConcepto < 0 && cEstado < 0) throw new Error("Indica la columna de concepto o la de estado para reconocer la matrícula 2027.");
  let ultima: string | null = null;
  for (const f of filas.slice(c.fila + 1)) {
    ultima = (cFecha >= 0 ? fecha(f?.[cFecha]) : null) ?? ultima; // una fecha vacía repite la de arriba
    const nombre = texto(f?.[cNombre]);
    if (nombre.length < 3) continue;
    const concepto = cConcepto >= 0 ? plano(f[cConcepto]) : "";
    if (cConcepto >= 0 && !concepto.includes(plano(q.textoConcepto))) continue;
    if (cEstado >= 0 && plano(f[cEstado]) !== plano(q.textoPagado)) continue;
    const monto = cMonto >= 0 ? numero(f[cMonto]) : 0;
    if (cMonto >= 0 && monto <= 0) continue;
    d.matriculas.push({ nombre, grado: cGrado >= 0 ? texto(f[cGrado]) : "", monto, fecha: ultima, tipo: /\bNUEV/.test(concepto) ? "Alumno nuevo" : /RENUEV/.test(concepto) ? "Renueva" : "" });
  }

  const a = m.apoderados;
  if (a.pestana) {
    const filas = hoja(a.pestana), c = cabecera(filas, a.colDni, a.pestana);
    const cA = obligatoria(c.col(a.colAlumno), a.colAlumno, a.pestana), cP = obligatoria(c.col(a.colApoderado), a.colApoderado, a.pestana), cD = c.col(a.colDni);
    const cC = c.col(a.colCelular), cR = c.col(a.colParentesco);
    for (const f of filas.slice(c.fila + 1)) {
      const alumno = texto(f?.[cA]), nombre = texto(f?.[cP]), dni = texto(f?.[cD]).replace(/[\s.-]/g, "").toUpperCase();
      if (!alumno && !nombre) continue;
      // Un DNI escrito como número pierde los ceros de adelante.
      const doc = /^\d{5,7}$/.test(dni) ? dni.padStart(8, "0") : dni;
      if (!/^[A-Z0-9]{8,12}$/.test(doc)) { d.avisos.push(`Apoderado de ${alumno || nombre}: el DNI falta o no es válido.`); continue; }
      d.apoderados.push({ alumno, nombre, dni: doc, celular: cC >= 0 ? texto(f[cC]) : "", parentesco: cR >= 0 ? texto(f[cR]) : "" });
    }
  }
  return d;
}
