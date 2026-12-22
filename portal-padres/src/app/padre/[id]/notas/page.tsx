import { SinMatricula } from "@/components/padre";
import { Marca, Titulo, Vacio } from "@/components/ui";
import { hijoDelPadre, notasDe, pagosDe } from "@/lib/padre";
import { nivelNota, porCurso, TIPOS } from "@/lib/notas";
import { fechaCorta } from "@/lib/reloj";

export default async function Notas({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { hijo, ajustes } = await hijoDelPadre(id);
  if (!hijo.habilitado) return <SinMatricula telefono={ajustes.telefono} />;
  if (ajustes.ocultarNotasConDeuda && (await pagosDe(id)).estado === "deuda") return <><Titulo>Notas</Titulo><Vacio>Las notas no están disponibles en el portal por ahora. Comunícate con el colegio{ajustes.telefono && ` al ${ajustes.telefono}`}.</Vacio></>;
  const cursos = porCurso(await notasDe(id));
  const min = ajustes.notaMinima;
  return (
    <>
      <Titulo>Notas</Titulo>
      {!cursos.length && <Vacio>Todavía no hay notas publicadas. Aparecerán aquí cuando los profesores las registren.</Vacio>}
      <div className="caja divide-y divide-linea">
        {cursos.map((c) => {
          const n = nivelNota(c.promedio, min);
          return (
            <details key={c.curso} className="group">
              <summary className="flex items-center gap-3 p-4">
                <span className="flex-1"><span className="block text-lg font-bold">{c.curso}</span><Marca tono={n.tono}>{n.texto}</Marca></span>
                <span className={`text-3xl font-bold tabular-nums ${n.tono === "mal" ? "text-mal" : "text-pizarra"}`}>{c.promedio.toFixed(1)}</span>
              </summary>
              <div className="space-y-4 px-4 pb-4">
                {c.periodos.map((p) => (
                  <section key={p.periodo}>
                    <h3 className="flex justify-between border-b-2 border-pizarra pb-1 font-bold"><span>{p.periodo}</span><span className="tabular-nums">Promedio {p.promedio.toFixed(1)}</span></h3>
                    <ul className="divide-y divide-linea">
                      {p.notas.map((x) => (
                        <li key={x.nombre + x.fecha} className="flex items-center justify-between gap-3 py-2">
                          <span>{x.nombre}<span className="block text-sm text-suave">{TIPOS[x.tipo]} · {fechaCorta(x.fecha)} · peso {x.peso}</span></span>
                          <span className={`text-xl font-bold tabular-nums ${x.nota < min ? "text-mal" : ""}`}>{x.nota}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </details>
          );
        })}
      </div>
      {cursos.length > 0 && <p className="mt-3 text-sm text-suave">Toca un curso para ver cada evaluación. Las notas van de 0 a 20 y se aprueba con {min}.</p>}
    </>
  );
}
