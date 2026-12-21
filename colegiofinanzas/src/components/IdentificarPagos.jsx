import { useEffect, useState } from "react";
import { Check, HelpCircle, UserSearch } from "lucide-react";
import { MESES_PAGO, soles } from "../lib/format.js";
import { api } from "../services/api.js";

// Pagos que entraron sin saber de qué alumno son: aquí se les asigna el alumno, el grado y los meses.
// Lo usan la Mini-App (personal con permiso de ingresos) y el Libro Caja de Dirección.
const sinTildes = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const corto = (m) => (m === "Matrícula" ? "Matríc." : m === "Setiembre" ? "Set." : m === "Noviembre" ? "Nov." : m === "Diciembre" ? "Dic." : m);
const fechaCorta = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

export default function IdentificarPagos({ refrescar = 0, alCambiar, compacto = false }) {
  const [pagos, setPagos] = useState(null);
  const [grados, setGrados] = useState(null);
  const [abierto, setAbierto] = useState(null);
  const [aviso, setAviso] = useState("");

  const cargar = () => api("/caja/por-identificar").then((r) => setPagos(r.pagos || [])).catch(() => setPagos([]));
  useEffect(() => { cargar(); }, [refrescar]);
  useEffect(() => { api("/caja/alumnos").then((r) => setGrados(r.grados || [])).catch(() => setGrados([])); }, []);

  if (!pagos || pagos.length === 0) return null;
  return (
    <section className="rounded-2xl bg-amber-100 p-4 dark:bg-amber-500/15">
      <h2 className="flex items-center gap-2 text-base font-bold text-amber-950 dark:text-amber-200"><HelpCircle size={17} />Pagos por identificar ({pagos.length})</h2>
      <p className="mt-0.5 text-xs text-amber-900 dark:text-amber-200">Entraron sin saber de quién son. Cuando lo sepas, toca «¿De quién es?» y elige al alumno: se anota en su casilla del grado.</p>
      {aviso && <p role="status" className="mt-2 flex items-center gap-2 rounded-xl bg-emerald-100 px-3 py-2 text-xs font-medium text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200"><Check size={14} />{aviso}</p>}
      <ul className="mt-3 space-y-2">
        {pagos.map((p) => (
          <li key={p.id} className="rounded-xl bg-white p-3.5 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1 leading-tight">
                <b className="num block text-xl text-emerald-700 dark:text-emerald-400">+{soles(p.monto)}</b>
                <span className="text-xs text-slate-500 dark:text-slate-400">{fechaCorta(p.fecha)} · {p.metodoPago}{p.nOperacion ? ` · op. ${p.nOperacion}` : ""}{compacto ? "" : ` · ${p.registradoPor}`}</span>
                {p.nota && <span className="mt-1 block text-xs text-slate-700 dark:text-slate-300">Pista: {p.nota}</span>}
              </div>
              {abierto !== p.id && (
                <button type="button" onClick={() => { setAbierto(p.id); setAviso(""); }} className="flex flex-none items-center gap-1.5 min-h-11 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700">
                  <UserSearch size={14} />¿De quién es?
                </button>
              )}
            </div>
            {abierto === p.id && (
              <Elegir pago={p} grados={grados} cancelar={() => setAbierto(null)}
                listo={(r, texto) => { setPagos(r.pagos || []); setAbierto(null); setAviso(texto); alCambiar?.(); }} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Elegir({ pago, grados, cancelar, listo }) {
  const [grado, setGrado] = useState("");
  const [alumno, setAlumno] = useState("");
  const [buscar, setBuscar] = useState("");
  const [meses, setMeses] = useState([]);
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const g = grados?.find((x) => x.hoja === grado);
  const a = g?.alumnos.find((x) => x.nombre === alumno);
  // Si se busca sin elegir grado, se busca en todos los grados
  const q = sinTildes(buscar.trim());
  const lista = (g ? [g] : q.length >= 2 ? grados || [] : []).flatMap((x) => x.alumnos.filter((y) => sinTildes(y.nombre).includes(q)).map((y) => ({ ...y, hoja: x.hoja }))).slice(0, 60);
  const alternar = (m) => setMeses(meses.includes(m) ? meses.filter((x) => x !== m) : MESES_PAGO.filter((x) => x === m || meses.includes(x)));
  const esperado = a?.pension ? a.pension * meses.filter((m) => m !== "Matrícula").length : 0;

  const guardar = async () => {
    if (!alumno) return setError("Elige al alumno.");
    if (!meses.length) return setError("Elige el mes (o la matrícula) que pagó.");
    setEnviando(true); setError("");
    try {
      const r = await api(`/caja/identificar/${pago.id}`, { metodo: "POST", cuerpo: { grado, alumno, meses } });
      listo(r, `Listo: ${soles(pago.monto)} quedó como pago de ${alumno} (${meses.join(", ")}).`);
    } catch (e) { setError(e.message); }
    setEnviando(false);
  };

  if (grados === null) return <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Cargando alumnos…</p>;
  if (grados.length === 0) return <p className="mt-3 rounded-xl bg-amber-100 px-3 py-2 text-xs text-amber-800">Aún no se leyó la lista de alumnos del libro. Dirección debe pulsar «Actualizar ahora».</p>;
  return (
    <div className="mt-3 space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
      {alumno ? (
        <button type="button" onClick={() => { setAlumno(""); setMeses([]); }} className="flex w-full items-center justify-between gap-3 rounded-xl bg-emerald-50 px-3.5 py-3 ring-1 ring-emerald-600 text-left text-sm font-semibold text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
          <span>{alumno} <span className="font-normal">· {grado.trim()}</span>{a?.pension ? <span className="ml-1 font-normal text-emerald-700 dark:text-emerald-300">· pensión {soles(a.pension)}</span> : null}</span><span className="text-xs font-semibold underline underline-offset-2">Cambiar</span>
        </button>
      ) : (
        <>
          <select className="field" value={grado} onChange={(e) => setGrado(e.target.value)} aria-label="Grado">
            <option value="">Todos los grados</option>
            {grados.map((x) => <option key={x.hoja} value={x.hoja}>{x.hoja.trim()} ({x.alumnos.length})</option>)}
          </select>
          <input className="field" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder={g ? "Escribe parte del nombre…" : "Escribe al menos 2 letras del nombre o apellido…"} aria-label="Buscar alumno" />
          {(g || q.length >= 2) && (
            <ul className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700">
              {lista.map((x) => (
                <li key={x.hoja + x.nombre}><button type="button" onClick={() => { setGrado(x.hoja); setAlumno(x.nombre); setMeses([]); }} className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                  <span>{x.nombre}{!g && <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">· {x.hoja.trim()}</span>}</span>{x.pension ? <span className="text-xs text-slate-500 dark:text-slate-400">{soles(x.pension, 0)}</span> : null}</button></li>
              ))}
              {lista.length === 0 && <li className="px-3 py-2 text-sm text-slate-500 dark:text-slate-400">No encontré alumnos con ese nombre.</li>}
            </ul>
          )}
        </>
      )}
      {alumno && (
        <div>
          <span className="label">Mes que pagó <span className="font-normal text-slate-500 dark:text-slate-400">· puedes elegir varios</span></span>
          <div className="grid grid-cols-4 gap-2">
            {MESES_PAGO.map((m) => (
              <button type="button" key={m} onClick={() => alternar(m)} aria-pressed={meses.includes(m)}
                className={`min-h-11 rounded-xl border px-1 py-2 text-xs font-semibold transition active:scale-95 ${meses.includes(m) ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}>{corto(m)}</button>
            ))}
          </div>
          {esperado > 0 && Math.abs(esperado - pago.monto) > 0.009 && (
            <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">Ojo: la pensión de esos meses suma {soles(esperado)} y el pago fue de {soles(pago.monto)}. Revisa que sean los meses correctos.</span>
          )}
        </div>
      )}
      {error && <p className="rounded-xl bg-coral-50 px-3 py-2 text-sm text-coral-700 dark:bg-coral-500/10 dark:text-coral-400">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={cancelar} className="btn-sec flex-1 justify-center">Cancelar</button>
        <button type="button" disabled={enviando} onClick={guardar} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
          <Check size={16} />{enviando ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </div>
  );
}
