/** Lo que el portal necesita de la hoja, sin importar cómo esté armada. */
export type DatosHoja = {
  alumnos: { nombre: string; grado: string; seccion: string }[];
  /** Un pago de matrícula 2027 por fila; varios pagos del mismo alumno se suman. */
  matriculas: { nombre: string; grado: string; monto: number; fecha: string | null; tipo: string }[];
  pensiones: { nombre: string; grado: string; mes: number; monto: number; pagado: number }[];
  apoderados: { alumno: string; nombre: string; dni: string; celular: string; parentesco: string }[];
  anioPensiones: number;
  avisos: string[];
};

export interface SheetsAdapter {
  nombre: string;
  leer(): Promise<DatosHoja>;
}

export type Mapeo = {
  grados: { pestanas: string[]; colAlumno: string; colPension: string; colSeccion: string; anio: number };
  matricula: { pestana: string; colAlumno: string; colGrado: string; colMonto: string; colFecha: string; colConcepto: string; textoConcepto: string; colEstado: string; textoPagado: string };
  apoderados: { pestana: string; colAlumno: string; colApoderado: string; colDni: string; colCelular: string; colParentesco: string };
};

/** De fábrica: la estructura del libro «LIBROS FINANZAS COLEGIO 2026». Se cambia en Panel → Google Sheets. */
export const MAPEO_INICIAL: Mapeo = {
  grados: {
    pestanas: ["INICIAL 3", "INICIAL 4", "INICIAL 5", "1ERO DE PRIMARIA", "2DO DE PRIMARIA", "3ERO DE PRIMARIA", "4TO DE PRIMARIA", "5TO DE PRIMARIA", "6TO DE PRIMARIA", "BASICO F", "INTERMEDIO F", "AVANZADO F", "SUPERIOR F", "PRE"],
    colAlumno: "ALUMNO", colPension: "PAGO", colSeccion: "", anio: 2026,
  },
  matricula: { pestana: "INGRESOS 2026 REGULAR", colAlumno: "NOMBRE DEL ALUMNO", colGrado: "GRADO", colMonto: "IMPORTE", colFecha: "FECHA", colConcepto: "MES", textoConcepto: "MATRICULA 2027", colEstado: "", textoPagado: "PAGADO" },
  apoderados: { pestana: "", colAlumno: "ALUMNO", colApoderado: "APODERADO", colDni: "DNI", colCelular: "CELULAR", colParentesco: "PARENTESCO" },
};
