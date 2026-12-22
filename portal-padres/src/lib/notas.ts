export const TIPOS = { practica: "Práctica", parcial: "Examen parcial", bimestral: "Examen bimestral", final: "Nota final" } as const;
export type TipoEvaluacion = keyof typeof TIPOS;
export const PERIODOS = ["Bimestre 1", "Bimestre 2", "Bimestre 3", "Bimestre 4"];

export type NotaFila = { curso: string; periodo: string; tipo: TipoEvaluacion; nombre: string; peso: number; fecha: string; nota: number };

/** Promedio ponderado por peso. Si el periodo tiene «Nota final», esa manda. */
export function promedio(notas: Pick<NotaFila, "nota" | "peso" | "tipo">[]): number | null {
  const finales = notas.filter((n) => n.tipo === "final");
  const l = finales.length ? finales : notas;
  const peso = l.reduce((s, n) => s + n.peso, 0);
  return peso > 0 ? Math.round((l.reduce((s, n) => s + n.nota * n.peso, 0) / peso) * 10) / 10 : null;
}
export function porCurso(filas: NotaFila[]) {
  return [...new Set(filas.map((f) => f.curso))].sort((a, b) => a.localeCompare(b, "es")).map((curso) => {
    const suyas = filas.filter((f) => f.curso === curso);
    const periodos = [...new Set(suyas.map((f) => f.periodo))].sort().map((periodo) => {
      const l = suyas.filter((f) => f.periodo === periodo);
      return { periodo, notas: l.sort((a, b) => a.fecha.localeCompare(b.fecha)), promedio: promedio(l)! };
    });
    return { curso, periodos, promedio: Math.round((periodos.reduce((s, p) => s + p.promedio, 0) / periodos.length) * 10) / 10 };
  });
}
export function nivelNota(n: number, minima: number): { texto: string; tono: "bien" | "medio" | "mal" } {
  if (n < minima) return { texto: "Necesita apoyo", tono: "mal" };
  if (n < 14) return { texto: "En proceso", tono: "medio" };
  return { texto: n >= 18 ? "Destacado" : "Buen avance", tono: "bien" };
}
