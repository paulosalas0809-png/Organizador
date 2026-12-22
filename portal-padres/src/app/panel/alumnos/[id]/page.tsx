import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { incidencias, pensiones } from "@/db/schema";
import { Formulario } from "@/components/cliente";
import { Campo, Marca, MarcaCuota, MarcaNivel, MarcaPago, Titulo } from "@/components/ui";
import { leerAjustes } from "@/lib/ajustes";
import { cronograma } from "@/lib/pagos";
import { tablero, TEXTO_QR, TONO_QR } from "@/lib/panel";
import { fechaCorta, hoy, MESES, momentoReal, soles } from "@/lib/reloj";
import { paginaPersonal, tiene } from "@/lib/sesion";
import { corregirGrado, desvincular, generarQr, guardarApoderado, revocarQr, validarMatricula } from "../../../acciones-panel";

export default async function FichaAlumno({ params }: { params: Promise<{ id: string }> }) {
  const p = await paginaPersonal("alumnos.ver"), { id } = await params;
  const x = (await tablero()).find((a) => a.id === id);
  if (!x) notFound();
  const db = await getDb(), a = await leerAjustes(), m = x.matricula;
  const puede = (k: Parameters<typeof tiene>[1]) => tiene(p, k);
  const cuotas = puede("pagos.ver") ? cronograma(await db.select().from(pensiones).where(eq(pensiones.alumnoId, id)), await hoy(), a) : [];
  const inc = puede("incidencias.crear") ? await db.select().from(incidencias).where(eq(incidencias.alumnoId, id)).orderBy(desc(incidencias.fecha)) : [];
  return (
    <>
      <Link href="/panel/alumnos" className="text-azul underline">Volver a alumnos</Link>
      <div className="mt-2"><Titulo extra={puede("pagos.ver") && x.pagada ? <MarcaPago estado={x.pago.estado} /> : null}>{x.nombre}</Titulo></div>
      <p className="-mt-3 mb-5 text-suave">{x.grado}{x.seccion && ` · Sección ${x.seccion}`}{!x.enHoja && " · ya no aparece en la hoja"}</p>
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="caja p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Matrícula 2027</h2><Marca tono={x.pagada ? "bien" : "medio"}>{x.pagada ? "Pagada" : m?.estadoHoja === "parcial" ? "Pago incompleto" : "Pendiente"}</Marca></div>
          <p className="mt-2">Según la hoja: {m?.estadoHoja === "pagada" ? "pagada" : m?.estadoHoja === "parcial" ? "pago incompleto" : "sin pago"}{puede("pagos.ver") && m?.monto ? `, ${soles(m.monto)}` : ""}{m?.fecha ? `, ${fechaCorta(m.fecha)}` : ""}{m?.tipo ? ` (${m.tipo.toLowerCase()})` : ""}.</p>
          {m?.manual && <p className="mt-1">Validada a mano por {m.manualPor}{m.manualEn && ` el ${await momentoReal(m.manualEn)}`}: «{m.manualMotivo}».</p>}
          {puede("qr.desbloquear") && (m?.manual
            ? <Formulario accion={validarMatricula} boton="Quitar validación manual" estilo="btn-borde" className="mt-3" confirmar={m.estadoHoja === "pagada" ? undefined : "El padre dejará de ver notas e incidencias hasta que la hoja muestre el pago."}><input type="hidden" name="alumno" value={id} /></Formulario>
            : !x.pagada && <Formulario accion={validarMatricula} boton="Validar y desbloquear" className="mt-3 space-y-3"><input type="hidden" name="alumno" value={id} /><input type="hidden" name="manual" value="si" /><Campo nombre="motivo" etiqueta="Motivo de la validación" placeholder="Pagó en efectivo, recibo 123" maxLength={200} required /></Formulario>)}
          {puede("apoderados.editar") && <details className="mt-4 border-t border-linea pt-3"><summary className="font-semibold text-azul">Corregir grado 2027</summary><Formulario accion={corregirGrado} boton="Guardar grado" estilo="btn-borde" className="mt-3 space-y-3"><input type="hidden" name="alumno" value={id} /><Campo nombre="grado" etiqueta="Grado que cursará en 2027" defaultValue={x.gradoManual ?? ""} placeholder={x.gradoHoja} ayuda={`Vacío = usar el de la hoja (${x.gradoHoja}).`} maxLength={60} /></Formulario></details>}
        </section>

        <section className="caja p-4">
          <h2 className="text-lg font-bold">Apoderados y acceso QR</h2>
          <div className="divide-y divide-linea">
            {await Promise.all(x.apoderados.map(async (ap) => {
              const vigente = ap.estadoQr === "entregado" && ap.qr?.id;
              return (
                <div key={ap.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-2"><p><b>{ap.nombre}</b><span className="block text-sm text-suave">{[ap.parentesco, `DNI ${ap.dni}`, ap.celular].filter(Boolean).join(" · ")}</span></p><Marca tono={TONO_QR[ap.estadoQr]}>{TEXTO_QR[ap.estadoQr]}</Marca></div>
                  <p className="mt-1 text-sm text-suave">{ap.estadoQr === "activado" ? `Último ingreso: ${ap.ultimoIngreso ? await momentoReal(ap.ultimoIngreso) : "todavía no"}` : vigente ? `Vence el ${await momentoReal(ap.qr!.expira)}` : ap.estadoQr === "bloqueado" ? "Se desbloquea cuando figure el pago de matrícula 2027." : ""}</p>
                  <div className="mt-3 flex flex-wrap items-start gap-2">
                    {vigente && puede("qr.emitir") && <Link className="btn btn-azul" href={`/panel/tarjeta/${ap.qr!.id}`}>Ver tarjeta y mensaje</Link>}
                    {["listo", "revocado", "vencido"].includes(ap.estadoQr) && puede("qr.emitir") && <Formulario accion={generarQr} boton="Generar QR" className=""><input type="hidden" name="apoderado" value={ap.id} /></Formulario>}
                    {["entregado", "activado"].includes(ap.estadoQr) && puede("qr.revocar") && <>
                      <Formulario accion={revocarQr} boton="Reemplazar QR" estilo="btn-borde" className="" confirmar="El acceso actual dejará de servir y el padre tendrá que activar el QR nuevo."><input type="hidden" name="apoderado" value={ap.id} /><input type="hidden" name="nuevo" value="si" /></Formulario>
                      <Formulario accion={revocarQr} boton="Revocar" estilo="btn-mal" className="" confirmar="El padre saldrá del portal y no podrá entrar hasta que generes otro QR."><input type="hidden" name="apoderado" value={ap.id} /></Formulario>
                    </>}
                  </div>
                  {puede("apoderados.editar") && <details className="mt-3"><summary className="font-semibold text-azul">Editar datos</summary><FormApoderado alumno={id} ap={ap} />{puede("qr.revocar") && <Formulario accion={desvincular} boton="Quitar vínculo con este alumno" estilo="btn-mal" className="mt-3" confirmar={`${ap.nombre} dejará de ver la información de ${x.nombre}.`}><input type="hidden" name="apoderado" value={ap.id} /><input type="hidden" name="alumno" value={id} /></Formulario>}</details>}
                </div>
              );
            }))}
          </div>
          {!x.apoderados.length && <p className="my-3 text-suave">Falta registrar al apoderado.</p>}
          {puede("apoderados.editar") && <details open={!x.apoderados.length} className="border-t border-linea pt-3"><summary className="font-semibold text-azul">Agregar apoderado</summary><p className="ayuda">Si ya tiene otro hijo en el colegio, usa el mismo DNI: verá a los dos en una sola cuenta.</p><FormApoderado alumno={id} /></details>}
        </section>

        {puede("pagos.ver") && (
          <section className="caja p-4">
            <div className="flex flex-wrap justify-between gap-2"><h2 className="text-lg font-bold">Pensiones {cuotas[0]?.anio}</h2>{x.pago.vencido > 0 && <p>Vencido: <b className="text-mal">{soles(x.pago.vencido)}</b></p>}</div>
            {cuotas.length ? <table className="tabla mt-2"><thead><tr><th>Mes</th><th>Vence</th><th className="text-right">Saldo</th><th>Estado</th></tr></thead><tbody>{cuotas.map((c) => <tr key={c.mes}><td>{MESES[c.mes - 1]}</td><td>{fechaCorta(c.vence)}</td><td className="text-right tabular-nums">{soles(c.saldo)}</td><td><MarcaCuota estado={c.estado} /></td></tr>)}</tbody></table> : <p className="mt-2 text-suave">La hoja no trae pensiones para este alumno.</p>}
          </section>
        )}
        {puede("incidencias.crear") && (
          <section className="caja p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Incidencias</h2><Link className="btn btn-borde" href={`/panel/incidencias?alumno=${id}`}>Registrar</Link></div>
            <ul className="mt-2 divide-y divide-linea">{inc.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><Link className="text-azul underline" href={`/panel/incidencias#${i.id}`}>{fechaCorta(i.fecha)} · {i.categoria}</Link><MarcaNivel nivel={i.nivel} /></li>)}{!inc.length && <li className="py-2 text-suave">Ninguna.</li>}</ul>
          </section>
        )}
      </div>
    </>
  );
}

function FormApoderado({ alumno, ap }: { alumno: string; ap?: { id: string; nombre: string; dni: string; celular: string; parentesco: string } }) {
  const k = ap?.id ?? "nuevo";
  return (
    <Formulario accion={guardarApoderado} boton="Guardar apoderado" estilo="btn-azul" limpiar={!ap} className="mt-3 grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="alumno" value={alumno} />{ap && <input type="hidden" name="id" value={ap.id} />}
      <Campo nombre="nombre" id={`nombre-${k}`} etiqueta="Nombre completo" defaultValue={ap?.nombre} maxLength={100} required />
      <Campo nombre="dni" id={`dni-${k}`} etiqueta="DNI o carné" defaultValue={ap?.dni} maxLength={15} required />
      <Campo nombre="celular" id={`celular-${k}`} etiqueta="Celular" type="tel" defaultValue={ap?.celular} maxLength={16} />
      <Campo nombre="parentesco" id={`parentesco-${k}`} etiqueta="Parentesco" defaultValue={ap?.parentesco} placeholder="Madre, padre, tía…" maxLength={30} />
    </Formulario>
  );
}
