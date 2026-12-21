import { useEffect, useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, Check, Delete, GraduationCap, LogOut, RefreshCw, Scale, ShieldAlert, UserRound } from "lucide-react";
import { useFinance } from "../context/FinanceContext.jsx";
import { MESES_PAGO, METODOS, SYNC, soles } from "../lib/format.js";
import { api } from "../services/api.js";
import IdentificarPagos from "./IdentificarPagos.jsx";

// Mini-App móvil para el personal autorizado: registra ingresos y gastos en tres toques.
// Nunca muestra saldos ni totales del colegio: solo los últimos 5 registros propios del día.
export default function MiniAppCaja({ incrustada = false }) {
  const { caja, cargarCaja } = useFinance();
  useEffect(() => { cargarCaja(); }, [cargarCaja]);
  // Se vuelve a comprobar el acceso cada 30 s: si Dirección bloquea a la persona, sale sola
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) cargarCaja(); }, 30000);
    return () => clearInterval(t);
  }, [cargarCaja]);
  // Al volver a la app sin versión nueva: se refrescan datos al instante, sin recargar ni tocar el formulario
  useEffect(() => {
    const f = () => { cargarCaja(); };
    window.addEventListener("cf-refrescar", f);
    return () => window.removeEventListener("cf-refrescar", f);
  }, [cargarCaja]);

  return (
    <div className={incrustada ? "" : "caja-app mx-auto min-h-screen max-w-md px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))]"}>
      {!caja.listo ? <p className="p-16 text-center text-sm text-slate-500 dark:text-slate-400">Cargando…</p> : caja.usuario ? <Registro /> : <Ingreso />}
    </div>
  );
}

function Ingreso() {
  const { caja, entrarCaja } = useFinance();
  const [perfil, setPerfil] = useState(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");

  const tocar = async (d) => {
    if (pin.length >= 4) return;
    const nuevo = pin + d;
    setPin(nuevo); setError("");
    if (nuevo.length === 4) {
      try { await entrarCaja(nuevo, perfil?.id); } catch (e) { setError(e.message); setPin(""); }
    }
  };

  return (
    <div className="text-center">
      <div className="cabecera !pb-8">
      <GraduationCap size={40} strokeWidth={1.75} className="mx-auto" />
      <h1 className="mt-2 text-3xl font-bold tracking-tight">Caja del colegio</h1>
      <p className="mt-1 text-sm text-indigo-100">{caja.colegio || "Registro rápido de ingresos y gastos"}</p>
      </div>

      {caja.perfiles.length > 0 && (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {caja.perfiles.map((p) => (
            <button key={p.id} onClick={() => { setPerfil(perfil?.id === p.id ? null : p); setPin(""); setError(""); }}
              className={`flex items-center gap-2 min-h-11 rounded-full border px-4 py-2 text-sm font-semibold transition ${perfil?.id === p.id ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-800"}`}>
              <UserRound size={15} />{p.cargo ? `${p.cargo} - ${p.nombre}` : p.nombre}
            </button>
          ))}
        </div>
      )}

      <p className="mt-7 text-base font-semibold">{perfil ? `PIN de ${perfil.nombre}` : "Ingresa tu PIN de 4 dígitos"}</p>
      <div className="mt-3 flex justify-center gap-3" aria-label={`${pin.length} de 4 dígitos`}>
        {[0, 1, 2, 3].map((i) => <i key={i} className={`h-4 w-4 rounded-full border-2 transition ${i < pin.length ? "scale-110 border-indigo-600 bg-indigo-600 dark:border-indigo-300 dark:bg-indigo-300" : "border-slate-400 dark:border-slate-600"}`} />)}
      </div>
      {caja.bloqueado && !error && <p className="mx-auto mt-4 flex max-w-xs items-center justify-center gap-2 rounded-xl bg-coral-50 px-3 py-2 text-sm text-coral-700 dark:bg-coral-500/10 dark:text-coral-400"><ShieldAlert size={16} />Tu acceso fue bloqueado por Dirección.</p>}
      {error && <p className="mx-auto mt-4 flex max-w-xs items-center justify-center gap-2 rounded-xl bg-coral-50 px-3 py-2 text-sm text-coral-700 dark:bg-coral-500/10 dark:text-coral-400"><ShieldAlert size={16} />{error}</p>}

      <div className="mx-auto mt-6 grid max-w-[18rem] grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "←"].map((d, i) => d === "" ? <span key={i} /> : (
          <button key={i} onClick={() => (d === "←" ? setPin(pin.slice(0, -1)) : tocar(d))} aria-label={d === "←" ? "Borrar" : d}
            className="num mx-auto grid h-18 w-18 place-items-center rounded-full bg-slate-200/70 text-3xl font-medium transition active:scale-95 active:bg-indigo-600 active:text-white dark:bg-slate-800">
            {d === "←" ? <Delete size={22} /> : d}
          </button>
        ))}
      </div>
    </div>
  );
}

const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const diaCorto = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-PE", { day: "numeric", month: "short" });
const VACIO = { monto: "", metodoPago: "BCP", concepto: "", nOperacion: "", grado: "", alumno: "", meses: [], docente: "", nota: "" };
const MESES_PLANILLA = MESES_PAGO.filter((m) => m !== "Matrícula");
const corto = (m) => (m === "Matrícula" ? "Matríc." : m === "Setiembre" ? "Set." : m === "Noviembre" ? "Nov." : m === "Diciembre" ? "Dic." : m);
const sinTildes = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function Registro() {
  const { caja, registrar, salirCaja } = useFinance();
  const u = caja.usuario;
  const tipos = u.permiso === "ingresos" ? ["ingreso"] : u.permiso === "gastos" ? ["gasto"] : ["ingreso", "gasto"];
  const pestanas = u.verBalance ? [...tipos, "balance"] : tipos;
  const [tipo, setTipo] = useState(tipos[0]);
  const [f, setF] = useState(VACIO);
  const [fechaMov, setFechaMov] = useState("");   // "" = hoy (se calcula al registrar, aunque la app quede abierta varios días)
  const [, setReloj] = useState(0);
  useEffect(() => { window.__cfOcupado = Boolean(f.monto || f.concepto || f.alumno || f.docente || f.nOperacion || f.grado || f.nota || f.meses.length || fechaMov); });
  useEffect(() => { const f = () => setReloj((n) => n + 1); document.addEventListener("visibilitychange", f); const t = setInterval(f, 60000); return () => { document.removeEventListener("visibilitychange", f); clearInterval(t); }; }, []);
  const [grados, setGrados] = useState(null);
  const [docentes, setDocentes] = useState(null);
  const [modoGasto, setModoGasto] = useState("general");
  const [sinSaber, setSinSaber] = useState(false);
  const [matricula, setMatricula] = useState("");   // "" | "renueva" | "nuevo" → pago de matrícula 2027
  const [refrescar, setRefrescar] = useState(0);
  const [buscar, setBuscar] = useState("");
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [hecho, setHecho] = useState(false);
  const monto = parseFloat(String(f.monto).replace(",", ".")) || 0;
  const pasaTope = u.tope > 0 && monto > u.tope;
  const esIngreso = tipo === "ingreso";
  const esMatricula = esIngreso && Boolean(matricula);
  const desconocido = esIngreso && sinSaber && !esMatricula;
  const esDocente = !esIngreso && modoGasto === "docente";

  useEffect(() => {
    api("/caja/alumnos").then((r) => { setGrados(r.grados || []); setDocentes(r.docentes || []); }).catch(() => { setGrados([]); setDocentes([]); });
  }, []);
  // Al volver a la app: fecha de hoy y listas al día, sin borrar nada de lo que ya se eligió o escribió
  useEffect(() => {
    const f = () => {
      setReloj((n) => n + 1);
      setRefrescar((n) => n + 1);
      api("/caja/alumnos").then((r) => { if (r.grados?.length) setGrados(r.grados); if (r.docentes) setDocentes(r.docentes); }).catch(() => {});
    };
    window.addEventListener("cf-refrescar", f);
    return () => window.removeEventListener("cf-refrescar", f);
  }, []);
  const docente = docentes?.find((d) => d.nombre === f.docente);
  const grado = grados?.find((g) => g.hoja === f.grado);
  const alumno = grado?.alumnos.find((a) => a.nombre === f.alumno);
  const lista = grado ? grado.alumnos.filter((a) => sinTildes(a.nombre).includes(sinTildes(buscar.trim()))) : [];

  // Monto sugerido: la pensión del alumno (o el sueldo del docente) por cada mes elegido; la matrícula se escribe a mano
  const unidad = esDocente ? docente?.sueldo || 0 : alumno?.pension || 0;
  const sugerido = unidad * f.meses.filter((m) => m !== "Matrícula").length;
  const alternarMes = (m) => {
    const orden = esDocente ? MESES_PLANILLA : MESES_PAGO;
    // Al docente se le paga un mes trabajado por registro; al alumno se le pueden marcar varios meses
    const meses = esDocente ? (f.meses.includes(m) ? [] : [m])
      : f.meses.includes(m) ? f.meses.filter((x) => x !== m) : orden.filter((x) => x === m || f.meses.includes(x));
    const nuevoSugerido = unidad * meses.filter((x) => x !== "Matrícula").length;
    const montoAuto = !f.monto || Number(f.monto) === sugerido;
    setF({ ...f, meses, monto: montoAuto && nuevoSugerido ? String(nuevoSugerido) : f.monto });
  };

  const resumen = monto > 0 && (desconocido ? `Pago por identificar · ${soles(monto)} por ${f.metodoPago}${f.nota.trim() ? ` · ${f.nota.trim()}` : ""}`
    : esMatricula ? f.grado && f.alumno.trim() ? `${f.alumno.trim()} (${f.grado.trim()}) · Matrícula 2027, ${matricula === "nuevo" ? "alumno nuevo" : "renueva"} · ${soles(monto)} por ${f.metodoPago}` : ""
    : esIngreso
    ? f.alumno && f.meses.length ? `${f.alumno} (${f.grado.trim()}) · ${f.meses.join(", ")} · ${soles(monto)} por ${f.metodoPago}` : ""
    : esDocente ? f.docente && f.meses.length ? `Pago a ${f.docente} · trabajó ${f.meses[0]} · ${soles(monto)} (va a GASTOS 2026 y a EGRESOS FIJOS)` : ""
    : f.concepto.trim() ? `${f.concepto.trim()} · ${soles(monto)}` : "");

  // Al pasar de renovación a alumno nuevo (o salir de matrícula) se limpia el alumno, no el grado
  const elegirMatricula = (m) => { if (m !== matricula) { setMatricula(m); setF({ ...f, alumno: "", meses: [], monto: f.alumno ? "" : f.monto }); setBuscar(""); setError(""); } };
  const salirMatricula = () => { if (matricula) elegirMatricula(""); };

  const enviar = async (e) => {
    e.preventDefault();
    if (esMatricula) {
      if (!f.grado) return setError("Elige el grado.");
      if (f.alumno.trim().length < 3) return setError(matricula === "nuevo" ? "Escribe el nombre del alumno nuevo." : "Elige al alumno.");
    } else if (esIngreso && !desconocido && grados?.length) {
      if (!f.grado) return setError("Elige el grado.");
      if (!f.alumno) return setError("Elige al alumno.");
      if (!f.meses.length) return setError("Elige el mes que pagó.");
    }
    if (esDocente) {
      if (!f.docente) return setError("Elige a la persona de egresos fijos.");
      if (!f.meses.length) return setError("Elige el mes que se le paga.");
    } else if (!esIngreso && !f.concepto.trim()) return setError("Escribe en qué se gastó.");
    if (!(monto > 0)) return setError("Escribe el monto.");
    setEnviando(true); setError("");
    try {
      const cuerpo = desconocido
        ? { tipo, monto, metodoPago: f.metodoPago, nOperacion: f.nOperacion, porIdentificar: true, nota: f.nota, fecha: fechaMov || hoyISO() }
        : esMatricula
        ? { tipo, monto, metodoPago: f.metodoPago, nOperacion: f.nOperacion, grado: f.grado, alumno: f.alumno.trim(), matricula, fecha: fechaMov || hoyISO() }
        : esIngreso
        ? { tipo, monto, metodoPago: f.metodoPago, nOperacion: f.nOperacion, grado: f.grado, alumno: f.alumno, meses: f.meses, concepto: f.concepto, fecha: fechaMov || hoyISO() }
        : esDocente ? { tipo, monto, metodoPago: "Efectivo", docente: f.docente, meses: f.meses, nOperacion: f.nOperacion, fecha: fechaMov || hoyISO() }
        : { tipo, monto, metodoPago: "Efectivo", concepto: f.concepto, nOperacion: f.nOperacion, fecha: fechaMov || hoyISO() };
      await registrar(cuerpo);
      setF({ ...VACIO, grado: f.grado, metodoPago: f.metodoPago, meses: esDocente ? f.meses : [] }); setBuscar(""); setFechaMov("");
      if (desconocido) { setSinSaber(false); setRefrescar((n) => n + 1); }
      setHecho(true); setTimeout(() => setHecho(false), 3500); window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) { setError(err.message); }
    setEnviando(false);
  };

  return (
    <div className="space-y-4">
      <header className="cabecera flex items-start gap-3 !pb-18">
        <div className="min-w-0 flex-1 leading-tight">
          <span className="flex items-center gap-1.5 text-xs text-indigo-100"><GraduationCap size={16} className="flex-none" />{caja.colegio || "Caja del colegio"}</span>
          <b className="mt-1 block truncate text-2xl font-bold tracking-tight">Hola, {u.nombre}</b>
          <span className="text-xs text-indigo-100">{u.permiso === "ambos" ? "Ingresos y gastos" : u.permiso === "ingresos" ? "Solo ingresos" : "Solo gastos"}{u.tope > 0 ? ` · tope ${soles(u.tope, 0)}` : ""}</span>
        </div>
        <button onClick={salirCaja} className="grid h-11 w-11 flex-none place-items-center rounded-full bg-white/15 transition hover:bg-white/25" title="Salir" aria-label="Salir"><LogOut size={17} /></button>
      </header>

      {hecho && (
        <div role="status" className="flex items-center gap-3 relative -mt-12 mb-16 rounded-2xl bg-emerald-600 p-3.5 text-white shadow-lg">
          <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-white text-emerald-700"><Check size={18} /></span>
          <div className="text-sm leading-tight"><b className="block">¡Registrado!</b><span className="text-xs">Se está anotando en tu hoja de Google Sheets.</span></div>
        </div>
      )}

      <div className={`pestanas grid gap-1 ${pestanas.length === 3 ? "grid-cols-3" : pestanas.length === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
          {pestanas.map((t) => {
            const activo = tipo === t, ing = t === "ingreso", bal = t === "balance";
            const color = bal ? "bg-indigo-600 text-white" : ing ? "bg-emerald-600 text-white" : "bg-coral-500 text-white";
            return (
              <button type="button" key={t} onClick={() => { setTipo(t); setError(""); }}
                className={`flex items-center justify-center min-h-13 gap-1.5 whitespace-nowrap rounded-xl font-bold transition ${pestanas.length === 3 ? "text-xs" : "text-base"} ${activo ? color : "text-slate-600 dark:text-slate-300"}`}>
                {bal ? <Scale size={17} className="flex-none" /> : ing ? <ArrowDownCircle size={17} className="flex-none" /> : <ArrowUpCircle size={17} className="flex-none" />}{bal ? "BALANCE" : ing ? "+ INGRESO" : "− GASTO"}
              </button>
            );
          })}
      </div>

      {tipo === "balance" ? <PanelBalance /> : (<>
      <form onSubmit={enviar} className="card space-y-5 !p-4">
        {esIngreso && (
          <div className="grid grid-cols-2 gap-2">
            <Opcion activa={!sinSaber && !matricula} onClick={() => { setSinSaber(false); salirMatricula(); setError(""); }} color="emerald" bloque>Sé de quién es</Opcion>
            <Opcion activa={sinSaber && !matricula} onClick={() => { setSinSaber(true); salirMatricula(); setError(""); }} color="indigo" bloque>No sé de quién es</Opcion>
            <div className="col-span-2"><Opcion activa={esMatricula} onClick={() => { if (!matricula) elegirMatricula("renueva"); }} color="emerald" bloque>Pago de matrícula 2027</Opcion></div>
          </div>
        )}
        {desconocido ? (
          <label className="block"><Paso n="1">Pista para identificarlo <span className="font-normal text-slate-500 dark:text-slate-400">· opcional</span></Paso>
            <input className="field" maxLength={80} value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} placeholder="Ej.: nombre en el voucher, quién lo trajo, Yape de Rosa…" />
            <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Se guarda como «pago por identificar». Cuando sepas de quién es, búscalo abajo en «Pagos por identificar» y elige al alumno.</span>
          </label>
        ) : esIngreso ? (
          <>
            {grados === null ? <p className="text-sm text-slate-500 dark:text-slate-400">Cargando grados y alumnos…</p> : grados.length === 0 ? (
              <p className="rounded-xl bg-amber-100 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Aún no se leyó la lista de alumnos del libro. Dirección debe pulsar «Actualizar ahora» en la conexión con la hoja.</p>
            ) : (
              <>
                <label className="block"><Paso n="1">Grado</Paso>
                  <select className="field" value={f.grado} onChange={(e) => { setF({ ...f, grado: e.target.value, alumno: matricula === "nuevo" ? f.alumno : "", meses: [], monto: matricula === "nuevo" ? f.monto : "" }); setBuscar(""); }}>
                    <option value="">Elige el grado…</option>
                    {grados.map((g) => <option key={g.hoja} value={g.hoja}>{g.hoja.trim()} ({g.alumnos.length})</option>)}
                  </select></label>
                {grado && esMatricula && (
                  <div>
                    <Paso n="2">¿Renueva o es nuevo?</Paso>
                    <div className="grid grid-cols-2 gap-2">
                      <Opcion activa={matricula === "renueva"} onClick={() => elegirMatricula("renueva")} color="emerald" bloque>Renueva matrícula</Opcion>
                      <Opcion activa={matricula === "nuevo"} onClick={() => elegirMatricula("nuevo")} color="emerald" bloque>Alumno nuevo</Opcion>
                    </div>
                  </div>
                )}
                {grado && (
                  <div>
                    <Paso n={esMatricula ? "3" : "2"}>{matricula === "nuevo" ? "Nombre del alumno nuevo" : "Alumno"}</Paso>
                    {matricula === "nuevo" ? (
                      <input className="field" maxLength={80} value={f.alumno} onChange={(e) => setF({ ...f, alumno: e.target.value })} placeholder="Apellidos y nombres…" aria-label="Nombre del alumno nuevo" />
                    ) : f.alumno ? (
                      <button type="button" onClick={() => setF({ ...f, alumno: "", meses: [], monto: "" })} className="flex w-full items-center justify-between gap-3 rounded-xl bg-emerald-50 px-3.5 py-3 text-left text-base ring-1 ring-emerald-600 font-semibold text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
                        <span>{f.alumno}{alumno?.pension && !esMatricula ? <span className="block text-xs font-normal text-emerald-700 dark:text-emerald-300">pensión {soles(alumno.pension)}</span> : null}</span><span className="text-xs font-semibold underline underline-offset-2">Cambiar</span>
                      </button>
                    ) : (
                      <>
                        <input className="field" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Escribe parte del nombre o apellido…" />
                        <ul className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                          {lista.map((a) => (
                            <li key={a.nombre}><button type="button" onClick={() => setF({ ...f, alumno: a.nombre, meses: [], monto: "" })} className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                              <span>{a.nombre}</span>{a.pension ? <span className="text-xs text-slate-500 dark:text-slate-400">{soles(a.pension, 0)}</span> : null}</button></li>
                          ))}
                          {lista.length === 0 && <li className="px-3 py-2 text-sm text-slate-500 dark:text-slate-400">No hay alumnos con ese nombre en este grado.</li>}
                        </ul>
                      </>
                    )}
                  </div>
                )}
                {f.alumno && !esMatricula && (
                  <div>
                    <Paso n="3">Mes que paga <span className="font-normal text-slate-500 dark:text-slate-400">· puedes elegir varios</span></Paso>
                    <div className="grid grid-cols-4 gap-2">
                      {MESES_PAGO.map((m) => <Opcion key={m} activa={f.meses.includes(m)} onClick={() => alternarMes(m)} color="emerald" bloque compacto>{corto(m)}</Opcion>)}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            {esDocente ? (
              docentes === null ? <p className="text-sm text-slate-500 dark:text-slate-400">Cargando la lista de egresos fijos…</p> : docentes.length === 0 ? (
                <p className="rounded-xl bg-amber-100 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Estoy leyendo la lista de la pestaña EGRESOS FIJOS del libro. Cierra y vuelve a abrir la app en un minuto.</p>
              ) : (
                <>
                  <label className="block"><Paso n="1">Persona de egresos fijos</Paso>
                    <select className="field" value={f.docente} onChange={(e) => setF({ ...f, docente: e.target.value, meses: [], monto: "" })}>
                      <option value="">Elige a quién se paga…</option>
                      {docentes.map((d) => <option key={d.nombre} value={d.nombre}>{d.nombre}{d.sueldo ? ` · ${soles(d.sueldo, 0)}` : ""}</option>)}
                    </select></label>
                  {f.docente && (
                    <div>
                      <Paso n="2">Mes que trabajó <span className="font-normal text-slate-500 dark:text-slate-400">· el de marzo se paga en abril: elige marzo</span></Paso>
                      <div className="grid grid-cols-4 gap-2">
                        {MESES_PLANILLA.map((m) => <Opcion key={m} activa={f.meses.includes(m)} onClick={() => alternarMes(m)} color="coral" bloque compacto>{corto(m)}</Opcion>)}
                      </div>
                      <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Se anota en GASTOS 2026 y la hoja lo suma sola en su casilla de EGRESOS FIJOS (mes trabajado) y en el dashboard de egresos.</span>
                    </div>
                  )}
                </>
              )
            ) : (
              <label className="block"><Paso n="1">En qué se gastó</Paso>
                <input className="field" maxLength={120} value={f.concepto} onChange={(e) => setF({ ...f, concepto: e.target.value })} placeholder="Ej.: almuerzo, luz, pago sueldo vilma…" />
                <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Escríbelo como en tu cuaderno: la hoja lo clasifica sola.</span>
                <span className="mt-3 block rounded-xl bg-indigo-50 px-3.5 py-3 text-xs leading-relaxed text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-200">
                  <b>Sueldos:</b> escribe «sueldo» y el nombre, y si quieres el mes que trabajó.<br />
                  • <b>sueldo jaime noviembre</b> → va a noviembre en EGRESOS FIJOS y en el dashboard sale en <b>diciembre</b> (el mes siguiente, cuando se paga).<br />
                  • <b>sueldo jaime</b> (sin mes) → cuenta como trabajo del mes anterior al pago.<br />
                  • Para Vilma escribe <b>sueldo vilma</b> o <b>pago vilma</b>; solo «vilma» va a sus gastos de dueña.
                </span></label>
            )}
          </>
        )}

        <label className="block text-center">
          <Paso n={desconocido ? "2" : esIngreso ? "4" : esDocente ? "3" : "2"} centro>{esMatricula ? "Monto de la matrícula" : esIngreso ? "Monto pagado" : esDocente ? "Monto pagado" : "Monto"}</Paso>
          <div className={`flex items-center justify-center gap-2 rounded-2xl px-4 py-4 ring-1 transition focus-within:ring-2 ${pasaTope ? "bg-coral-50 ring-coral-500 dark:bg-coral-500/10" : esIngreso ? "bg-emerald-50 ring-emerald-600/25 focus-within:ring-emerald-600 dark:bg-emerald-500/10 dark:ring-emerald-400/30" : "bg-coral-50 ring-coral-500/25 focus-within:ring-coral-500 dark:bg-coral-500/10 dark:ring-coral-400/30"}`}>
            <span className="text-2xl font-semibold text-slate-500 dark:text-slate-400">S/</span>
            <input inputMode="decimal" value={f.monto} onChange={(e) => setF({ ...f, monto: e.target.value.replace(/[^\d.,]/g, "") })} placeholder="0.00"
              aria-label="Monto en Soles" className="num w-full bg-transparent text-center text-5xl font-bold tracking-tight outline-none placeholder:text-slate-400/60 dark:placeholder:text-slate-600" />
          </div>
          {pasaTope && <span className="mt-1 block text-xs font-medium text-coral-600">Supera tu tope de {soles(u.tope)}. Pide a Dirección que lo registre.</span>}
        </label>

        {esIngreso && (
          <div>
            <span className="label">Medio de pago</span>
            <div className="grid grid-cols-3 gap-2">
              {METODOS.slice(0, 3).map((m) => <Opcion key={m} activa={f.metodoPago === m} onClick={() => setF({ ...f, metodoPago: m })} color="indigo" bloque>{m}</Opcion>)}
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="min-w-0"><span className="label">Fecha</span>
            <input type="date" className="field block w-full min-w-0 max-w-full appearance-none" value={fechaMov || hoyISO()} max={hoyISO()} onChange={(e) => setFechaMov(e.target.value === hoyISO() ? "" : e.target.value)} /></label>
          <label className="min-w-0"><span className="label">N.° operación</span>
            <input className="field" maxLength={40} value={f.nOperacion} onChange={(e) => setF({ ...f, nOperacion: e.target.value })} placeholder="Opcional" /></label>
        </div>
        {fechaMov && <p className="rounded-xl bg-amber-100 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Ojo: este registro va con fecha <b>{diaCorto(fechaMov)}</b>, no de hoy. Si es de hoy, vuelve a poner la fecha de hoy.</p>}

        {resumen && (
          <div className={`border-t border-dashed border-slate-300 pt-4 text-base font-semibold dark:border-slate-700`}>
            <span className="mb-0.5 block text-xs font-medium text-slate-500 dark:text-slate-400">Vas a registrar</span>{resumen}
          </div>
        )}
        {error && <p className="rounded-xl bg-coral-50 px-3 py-2 text-sm text-coral-700 dark:bg-coral-500/10 dark:text-coral-400">{error}</p>}
        <button disabled={enviando || pasaTope} className={`flex w-full items-center justify-center gap-2 min-h-14 rounded-2xl px-2 py-3.5 text-[0.95rem] font-bold tracking-tight text-white transition active:scale-[0.98] disabled:opacity-50 ${hecho ? "bg-slate-900 dark:bg-slate-700" : esIngreso ? "bg-emerald-600 hover:bg-emerald-700" : "bg-coral-500 hover:bg-coral-600"}`}>
          {hecho ? <><Check size={20} />Registrado</> : enviando ? "Enviando…" : `Registrar ${esIngreso ? "ingreso" : "gasto"}${monto > 0 ? ` de ${soles(monto)}` : ""} · ${fechaMov ? diaCorto(fechaMov) : `hoy ${diaCorto(hoyISO())}`}`}
        </button>
      </form>

      {tipos.includes("ingreso") && <IdentificarPagos refrescar={refrescar} compacto />}

      <section>
        <h2 className="mb-2 mt-2 px-1 text-base font-bold">Tus últimos registros de hoy</h2>
        {caja.recientes.length === 0 ? <p className="card !p-4 text-sm text-slate-500 dark:text-slate-400">Aún no registras movimientos hoy.</p> : (
          <ul className="card divide-y divide-slate-100 !p-0 dark:divide-slate-800">
            {caja.recientes.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                <span className={`grid h-9 w-9 flex-none place-items-center rounded-full ${t.tipo === "ingreso" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-coral-100 text-coral-700 dark:bg-coral-500/15 dark:text-coral-400"}`}>
                  {t.tipo === "ingreso" ? <ArrowDownCircle size={18} /> : <ArrowUpCircle size={18} />}</span>
                <div className="min-w-0 flex-1 leading-tight">
                  <b className="block truncate text-sm font-semibold">{t.concepto || t.categoria}</b>
                  <span className="text-xs text-slate-500 dark:text-slate-400">{t.fecha?.slice(8, 10)}/{t.fecha?.slice(5, 7)} · {t.categoria}{t.sync === "error" && t.syncMsg ? ` · ${t.syncMsg}` : ""}</span>
                </div>
                <div className="text-right leading-tight">
                  <b className={`num block text-sm ${t.tipo === "ingreso" ? "text-emerald-700 dark:text-emerald-400" : "text-coral-600 dark:text-coral-400"}`}>{t.tipo === "ingreso" ? "+" : "−"}{soles(t.monto)}</b>
                  <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-xs font-medium ${SYNC[t.sync]?.clase}`}>{SYNC[t.sync]?.texto}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      </>)}
    </div>
  );
}

const fechaCorta = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

function PanelBalance() {
  const [b, setB] = useState(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [ver, setVer] = useState("resumen");
  const cargar = (forzar) => {
    setCargando(true); setError("");
    api(`/caja/balance${forzar ? "?forzar=1" : ""}`).then(setB).catch((e) => setError(e.message)).finally(() => setCargando(false));
  };
  useEffect(() => { cargar(false); }, []);
  const lista = b ? (ver === "ingresos" ? b.ultimosIngresos : b.ultimosGastos) || [] : [];
  const r = b?.resumen;
  return (
    <div className="space-y-4">
      <section className="campo-azul rounded-2xl bg-indigo-600 p-5 text-white">
        <div className="flex items-center"><span className="flex-1 text-sm font-medium text-indigo-100">Dinero que debería haber ahora</span>
          <button onClick={() => cargar(true)} disabled={cargando} className="grid h-11 w-11 place-items-center rounded-full bg-white/15 transition hover:bg-white/30" title="Actualizar" aria-label="Actualizar">
            <RefreshCw size={16} className={cargando ? "animate-spin" : ""} /></button></div>
        <b className="num mb-1 block text-[2.6rem] font-bold leading-tight tracking-tight">{b ? soles(b.resultado) : cargando ? "…" : "—"}</b>
        <span className="block text-xs text-indigo-100">Ingresos menos egresos del año, según el BALANCE GENERAL de tu Sheets{b?.leido ? ` · leído ${b.leido}` : ""}</span>
        {b && (
          <div className="mt-4 grid grid-cols-2 divide-x divide-white/25 border-t border-white/25 pt-4 text-lg">
            <div><span className="block text-xs text-indigo-100">Ingresos totales</span><b className="num">{soles(b.ingresos)}</b></div>
            <div className="pl-4"><span className="block text-xs text-indigo-100">Egresos totales</span><b className="num">{soles(b.egresos)}</b></div>
          </div>
        )}
      </section>
      {error && <p className="rounded-xl bg-coral-50 px-3 py-2 text-sm text-coral-700 dark:bg-coral-500/10 dark:text-coral-400">{error}</p>}
      {b && (
        <div className="grid grid-cols-3 gap-2">
          <Opcion activa={ver === "resumen"} onClick={() => setVer("resumen")} color="indigo" bloque compacto>Resumen</Opcion>
          <Opcion activa={ver === "meses"} onClick={() => setVer("meses")} color="indigo" bloque compacto>Por mes</Opcion>
          <Opcion activa={ver === "ingresos" || ver === "gastos"} onClick={() => setVer("ingresos")} color="indigo" bloque compacto>Movimientos</Opcion>
        </div>
      )}
      {b && ver === "resumen" && r && (
        <>
          <section className="card space-y-1 !p-4">
            <h3 className="text-lg font-bold tracking-tight">Estado de resultados {r.periodo && <span className="text-xs font-normal tracking-normal text-slate-500 dark:text-slate-400">· {r.periodo}</span>}</h3>
            <Grupo titulo="Ingresos" g={r.ingresos} color="emerald" />
            <Grupo titulo="Egresos operativos" g={r.operativos} color="coral" />
            <Fila nombre="Resultado operativo" valor={r.resultadoOperativo} fuerte />
            <Grupo titulo="Gastos de los dueños" g={r.duenos} color="coral" />
            <Fila nombre="Total egresos" valor={r.totalEgresos} fuerte />
            <Fila nombre="Resultado neto" valor={r.resultadoNeto} fuerte grande />
          </section>
          {r.indicadores?.length > 0 && (
            <section className="card !p-4">
              <h3 className="mb-3 text-lg font-bold tracking-tight">Indicadores clave</h3>
              <ul className="space-y-2">
                {r.indicadores.map((x) => (
                  <li key={x.nombre} className="flex items-start gap-3">
                    <div className="min-w-0 flex-1 leading-tight"><b className="block text-sm">{x.nombre}</b><span className="text-xs text-slate-500 dark:text-slate-400">{x.nota}</span></div>
                    <b className="num whitespace-nowrap text-sm">{x.valor}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {b && ver === "meses" && r && (
        <ul className="card divide-y divide-slate-100 !p-0 dark:divide-slate-800">
          {r.mensual.map((m) => (
            <li key={m.mes} className="px-4 py-3">
              <div className="flex items-center"><b className="flex-1 text-sm">{m.mes}</b>
                <b className={`num text-base ${neg(m.resultado) ? "text-coral-600 dark:text-coral-400" : "text-emerald-700 dark:text-emerald-400"}`}>{m.resultado}</b></div>
              <div className="mt-1 grid grid-cols-3 gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Ingresos<b className="num block text-xs text-slate-700 dark:text-slate-200">{m.ingresos}</b></span>
                <span>Egresos<b className="num block text-xs text-slate-700 dark:text-slate-200">{m.egresos}</b></span>
                <span>Saldo acumulado<b className={`num block text-xs ${neg(m.saldo) ? "text-coral-600 dark:text-coral-400" : "text-slate-700 dark:text-slate-200"}`}>{m.saldo}</b></span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {b && (ver === "ingresos" || ver === "gastos") && (
        <section className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Opcion activa={ver === "ingresos"} onClick={() => setVer("ingresos")} color="emerald" bloque>Últimos ingresos</Opcion>
            <Opcion activa={ver === "gastos"} onClick={() => setVer("gastos")} color="coral" bloque>Últimos egresos</Opcion>
          </div>
          {lista.length === 0 ? <p className="card !p-4 text-sm text-slate-500 dark:text-slate-400">No hay movimientos.</p> : (
            <ul className="card divide-y divide-slate-100 !p-0 dark:divide-slate-800">
              {lista.map((t, i) => (
                <li key={i} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 leading-tight">
                    <b className="block truncate text-sm">{t.concepto || "(sin concepto)"}</b>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{fechaCorta(t.fecha)}{t.grado ? ` · ${t.grado}` : ""}{t.mes ? ` · ${t.mes}` : ""}{t.medio ? ` · ${t.medio}` : ""}</span>
                  </div>
                  <b className={`num text-sm ${ver === "ingresos" ? "text-emerald-700 dark:text-emerald-400" : "text-coral-600 dark:text-coral-400"}`}>{ver === "ingresos" ? "+" : "−"}{soles(t.monto)}</b>
                </li>
              ))}
            </ul>
          )}
          <p className="px-1 text-xs text-slate-500 dark:text-slate-400">Son los últimos 25 movimientos anotados en INGRESOS 2026 REGULAR y GASTOS 2026 (de la app o escritos a mano).</p>
        </section>
      )}
    </div>
  );
}

const neg = (v) => String(v || "").trim().startsWith("-");

function Fila({ nombre, valor, pct, fuerte, grande, sangria }) {
  return (
    <div className={`flex items-baseline gap-2 ${fuerte ? "border-t border-slate-200 pt-2 dark:border-slate-800" : ""} ${sangria ? "pl-3" : ""}`}>
      <span className={`min-w-0 flex-1 ${fuerte ? "font-bold" : "text-slate-600 dark:text-slate-300"} ${grande ? "text-lg" : "text-sm"}`}>{nombre}</span>
      {pct && <span className="num text-xs text-slate-500 dark:text-slate-400">{pct}</span>}
      <b className={`num whitespace-nowrap ${grande ? "text-lg" : "text-sm"} ${fuerte && neg(valor) ? "text-coral-600 dark:text-coral-400" : ""}`}>{valor || "—"}</b>
    </div>
  );
}

function Grupo({ titulo, g, color }) {
  if (!g) return null;
  return (
    <div className="space-y-1.5 pb-2 pt-3">
      <span className={`block text-sm font-bold ${color === "emerald" ? "text-emerald-700 dark:text-emerald-400" : "text-coral-600 dark:text-coral-400"}`}>{titulo}</span>
      {g.lineas.map((l) => <Fila key={l.nombre} nombre={l.nombre} valor={l.total} pct={l.pct} sangria />)}
      <Fila nombre={`Total ${titulo.toLowerCase()}`} valor={g.total} pct={g.pct} fuerte />
    </div>
  );
}

const COLOR = {
  emerald: "border-emerald-600 bg-emerald-600 text-white",
  coral: "border-coral-500 bg-coral-500 text-white",
  indigo: "border-indigo-600 bg-indigo-600 text-white",
};
function Paso({ n, children, centro }) {
  return (
    <span className={`mb-2 flex items-center gap-2 text-sm font-semibold ${centro ? "justify-center" : ""}`}>
      <i className="num grid h-6 w-6 flex-none place-items-center rounded-full bg-indigo-100 text-xs font-bold not-italic text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-200">{n}</i>{children}
    </span>
  );
}

function Opcion({ activa, onClick, children, color, bloque, compacto }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={activa}
      className={`min-h-11 rounded-xl border ${compacto ? "px-1 py-2 text-xs" : "px-2 py-2 text-sm"} font-semibold transition active:scale-95 ${bloque ? "w-full" : ""} ${activa ? COLOR[color] : "border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}>
      {children}
    </button>
  );
}
