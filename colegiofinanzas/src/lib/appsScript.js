// Código de Google Apps Script que recibe cada registro de la Mini-App y lo escribe en el libro del colegio.
export const appsScript = (clave) => `// ColegioFinanzas OS → libro del colegio (Google Sheets)
// Extensiones → Apps Script → borra todo, pega esto y guarda.
// Implementar → Nueva implementación → Aplicación web · Ejecutar como: Yo · Acceso: Cualquier usuario.
// Copia la URL que termina en /exec y pégala en el panel de ColegioFinanzas.
//
// · Gasto   → fila nueva en GASTOS 2026 (concepto, monto, fecha).
// · Pago a docente → se suma en su casilla del mes en la planilla (columna «DOCENTE / PERSONAL» de GASTOS 2026);
//             en la lista de gastos queda una línea de constancia sin monto, para no contarlo dos veces.
// · Ingreso → fila nueva en INGRESOS 2026 REGULAR (fecha, alumno, medio, importe, grado, mes)
//             y el monto se suma en la casilla del alumno y del mes en la hoja de su grado.
// Cada fila guarda su código en la columna «ID APP» para poder corregirla o borrarla desde el panel.
// Seguridad: solo acepta pedidos que traen la CLAVE de tu panel. Nadie más puede escribir ni leer.
// (El libro puede quedar «Restringido»: el panel lo lee a través de este script.)
// DriveApp.getFiles() ← esta línea pide el permiso para exportar el libro; no la borres.

const CLAVE = "${clave}";
const VERSION = 7;
const HOJA_GASTOS = "GASTOS 2026";
const HOJA_INGRESOS = "INGRESOS 2026 REGULAR";
const COLUMNA_ID = "ID APP";
const MESES = {
  "Matrícula": ["MATRICULA"], "Marzo": ["MARZO"], "Abril": ["ABRIL"], "Mayo": ["MAYO"], "Junio": ["JUNIO"],
  "Julio": ["JULIO"], "Agosto": ["AGOSTO"], "Setiembre": ["SETIEMBRE", "SEIEMBRE", "SEPTIEMBRE", "SETIEMB"],
  "Octubre": ["OCTUBRE"], "Noviembre": ["NOVIEMBRE"], "Diciembre": ["DICIEMBRE"]
};

function doPost(e) {
  const candado = LockService.getScriptLock();
  candado.waitLock(25000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (!CLAVE || d.clave !== CLAVE) return responder({ ok: false, error: "Clave incorrecta: copia otra vez el código del panel." });
    const libro = SpreadsheetApp.getActiveSpreadsheet();
    if (d.accion === "leer") return responder({ ok: true, xlsx: exportar(libro) });
    const faltan = [HOJA_GASTOS, HOJA_INGRESOS].filter(function (n) { return !libro.getSheetByName(n); });
    if (faltan.length) return responder({ ok: false, error: "No encuentro la hoja: " + faltan.join(", ") });
    if (d.accion === "balance") return responder(balance(libro));
    if (d.accion === "ids") return responder({ ok: true, version: VERSION, ids: idsVivos(libro) });
    if (d.accion === "prueba") return responder({ ok: true, version: VERSION, mensaje: "Conexión correcta con «" + libro.getName() + "»" });
    if (d.tipo !== "gasto" && d.tipo !== "ingreso") return responder({ ok: false, error: "Pedido no reconocido." });

    const hoja = libro.getSheetByName(d.tipo === "gasto" ? HOJA_GASTOS : HOJA_INGRESOS);
    const colId = columnaId(hoja);
    let fila = buscarId(hoja, colId, d.id);
    if (fila) deshacerGrado(libro, hoja.getRange(fila, colId).getNote());   // corrección o borrado

    if (d.accion === "eliminar") {
      if (fila) hoja.getRange(fila, 1, 1, colId).clearContent().clearNote();
      return responder({ ok: true, mensaje: "Borrado de la hoja" });
    }
    if (!fila) fila = primeraVacia(hoja);
    const dia = fecha(d.fecha, libro);
    let valores;
    if (d.tipo === "gasto" && d.docente) {
      valores = [d.concepto + " · S/ " + Number(d.monto) + " (en planilla)", "", dia];
      hoja.getRange(fila, 1, 1, 3).setValues([valores]);
      hoja.getRange(fila, 3).setNumberFormat("d-mmm");
    } else if (d.tipo === "gasto") {
      valores = [d.concepto, Number(d.monto), dia];
      hoja.getRange(fila, 1, 1, 3).setValues([valores]);
      hoja.getRange(fila, 3).setNumberFormat("d-mmm");
    } else {
      const meses = String(d.meses || "").toUpperCase();
      valores = [dia, String(d.alumno || d.concepto || "").toUpperCase(), d.metodoPago, Number(d.monto), String(d.grado || "").trim(), meses];
      hoja.getRange(fila, 1, 1, 6).setValues([valores]);
      hoja.getRange(fila, 1).setNumberFormat("d-mmm");
    }
    const celdaId = hoja.getRange(fila, colId).setValue(d.id);
    let mensaje = "Anotado en " + hoja.getName() + ", fila " + fila;
    if (d.tipo === "gasto" && d.docente && d.meses) {
      const r = anotarDocente(hoja, d);
      celdaId.setNote(JSON.stringify(r.cambios));
      mensaje += r.aviso ? " · " + r.aviso : " y en la planilla de docentes";
    }
    if (d.tipo !== "gasto" && d.grado && d.alumno && d.meses) {
      const r = anotarGrado(libro, d, dia);
      celdaId.setNote(JSON.stringify(r.cambios));
      mensaje += r.aviso ? " · " + r.aviso : " y en la hoja " + String(d.grado).trim();
    }
    return responder({ ok: true, mensaje: mensaje });
  } catch (err) {
    return responder({ ok: false, error: String(err && err.message || err) });
  } finally {
    candado.releaseLock();
  }
}

// ---------------------------------------------------------------- filas que siguen en la hoja (solo lectura)

function idsVivos(libro) {
  const salida = [];
  [[HOJA_GASTOS, 3], [HOJA_INGRESOS, 6]].forEach(function (par) {
    const h = libro.getSheetByName(par[0]);
    if (!h || h.getLastRow() < 2) return;
    const titulos = h.getRange(1, 1, 1, Math.max(h.getLastColumn(), 1)).getValues()[0];
    const c = titulos.indexOf(COLUMNA_ID) + 1;
    if (c < 1) return;
    const v = h.getRange(2, 1, h.getLastRow() - 1, c).getValues();
    v.forEach(function (r) {
      const id = String(r[c - 1] || "").trim();
      const conDatos = r.slice(0, par[1]).some(function (x) { return x !== "" && x !== null; });
      if (id && conDatos) salida.push(id);
    });
  });
  return salida;
}

// ---------------------------------------------------------------- balance (solo lectura)

function balance(libro) {
  const bg = libro.getSheetByName("BALANCE GENERAL");
  const tot = bg ? bg.getRange("A5:G5").getValues()[0] : [];
  function ultimas(nombre, cols) {
    const h = libro.getSheetByName(nombre);
    if (!h || h.getLastRow() < 2) return [];
    const n = h.getLastRow();
    const desde = Math.max(2, n - 400);
    const v = h.getRange(desde, 1, n - desde + 1, cols).getValues();
    const salida = [];
    let ultimaFecha = null;
    v.forEach(function (r) {
      const fc = nombre === HOJA_GASTOS ? r[2] : r[0];
      if (fc instanceof Date) ultimaFecha = fc;
      const monto = numero(nombre === HOJA_GASTOS ? r[1] : r[3]);
      if (!monto) return;
      const f = fc instanceof Date ? fc : ultimaFecha;
      const dia = f ? Utilities.formatDate(f, libro.getSpreadsheetTimeZone(), "yyyy-MM-dd") : "";
      salida.push(nombre === HOJA_GASTOS ? { fecha: dia, concepto: String(r[0]), monto: monto }
        : { fecha: dia, concepto: String(r[1]), monto: monto, medio: String(r[2]), grado: String(r[4]), mes: String(r[5]) });
    });
    return salida.slice(-25).reverse();
  }
  const hoja = bg ? bg.getRange(1, 1, Math.min(bg.getLastRow(), 120), Math.min(bg.getLastColumn(), 14)).getDisplayValues() : [];
  return { ok: true, version: VERSION, ingresos: numero(tot[0]), egresos: numero(tot[3]), resultado: numero(tot[6]), hoja: hoja,
           ultimosIngresos: ultimas(HOJA_INGRESOS, 6), ultimosGastos: ultimas(HOJA_GASTOS, 3) };
}

// ---------------------------------------------------------------- hoja del grado

function anotarGrado(libro, d, dia) {
  const hoja = libro.getSheetByName(d.grado);
  if (!hoja) return { cambios: [], aviso: "no encontré la hoja del grado " + d.grado };
  const datos = hoja.getRange(1, 1, Math.min(hoja.getLastRow(), 400), hoja.getLastColumn()).getValues();
  let cab = -1, colNombre = -1;
  for (let i = 0; i < Math.min(6, datos.length) && cab < 0; i++) {
    for (let j = 0; j < datos[i].length; j++) if (plano(datos[i][j]) === "ALUMNO") { cab = i; colNombre = j; break; }
  }
  if (cab < 0) return { cambios: [], aviso: "la hoja del grado no tiene la columna ALUMNO" };
  let filaAlumno = -1;
  for (let i = cab + 1; i < datos.length; i++) if (plano(datos[i][colNombre]) === plano(d.alumno)) { filaAlumno = i; break; }
  if (filaAlumno < 0) return { cambios: [], aviso: "no encontré a " + d.alumno + " en " + d.grado };

  const meses = String(d.meses).split(",").map(function (m) { return m.trim(); }).filter(String);
  const parte = Math.round(Number(d.monto) / meses.length * 100) / 100;
  const cambios = [], noHallados = [];
  meses.forEach(function (mes) {
    const nombres = MESES[mes] || [plano(mes)];
    const col = datos[cab].findIndex(function (t) { return nombres.indexOf(plano(t)) >= 0; });
    if (col < 0) { noHallados.push(mes); return; }
    const celda = hoja.getRange(filaAlumno + 1, col + 1);
    const antes = numero(celda.getValue());
    celda.setValue(antes + parte);
    cambios.push({ h: hoja.getName(), f: filaAlumno + 1, c: col + 1, m: parte });
    if (plano(datos[cab][col + 1]) === "FECHA" && !datos[filaAlumno][col + 1]) {
      hoja.getRange(filaAlumno + 1, col + 2).setValue(dia).setNumberFormat("dd/mm/yyyy");
      cambios.push({ h: hoja.getName(), f: filaAlumno + 1, c: col + 2, fecha: true });
    }
  });
  return { cambios: cambios, aviso: noHallados.length ? "no encontré la columna de " + noHallados.join(", ") : "" };
}

// ---------------------------------------------------------------- planilla de docentes

function anotarDocente(hoja, d) {
  const datos = hoja.getRange(1, 1, 80, Math.min(hoja.getMaxColumns(), 52)).getValues();
  const titulos = datos[0].map(plano);
  const col = titulos.findIndex(function (t) { return t.indexOf("DOCENTE") === 0; });
  if (col < 0) return { cambios: [], aviso: "no encontré la planilla de docentes (columna «DOCENTE / PERSONAL»)" };
  const buscado = plano(d.docente);
  let fila = -1, libre = -1;
  for (let i = 1; i < datos.length; i++) {
    const nombre = plano(datos[i][col]);
    if (nombre.indexOf("TOTAL") >= 0) break;
    if (nombre === buscado) { fila = i; break; }
    if (!nombre && libre < 0) libre = i;
  }
  if (fila < 0) {
    if (libre < 0) return { cambios: [], aviso: "la planilla no tiene filas libres para un docente nuevo" };
    fila = libre;
    hoja.getRange(fila + 1, col + 1).setValue(String(d.docente).toUpperCase());
  }
  const meses = String(d.meses).split(",").map(function (m) { return m.trim(); }).filter(String);
  const parte = Math.round(Number(d.monto) / meses.length * 100) / 100;
  const cambios = [], noHallados = [];
  meses.forEach(function (mes) {
    const nombres = MESES[mes] || [plano(mes)];
    let c = -1;
    for (let j = col + 1; j < titulos.length; j++) if (nombres.indexOf(titulos[j]) >= 0) { c = j; break; }
    if (c < 0) { noHallados.push(mes); return; }
    const celda = hoja.getRange(fila + 1, c + 1);
    celda.setValue(numero(celda.getValue()) + parte);
    cambios.push({ h: hoja.getName(), f: fila + 1, c: c + 1, m: parte });
  });
  return { cambios: cambios, aviso: noHallados.length ? "no encontré la columna de " + noHallados.join(", ") : "" };
}

function deshacerGrado(libro, nota) {
  if (!nota) return;
  let cambios = [];
  try { cambios = JSON.parse(nota); } catch (e) { return; }
  cambios.forEach(function (x) {
    const hoja = libro.getSheetByName(x.h);
    if (!hoja) return;
    const celda = hoja.getRange(x.f, x.c);
    if (x.fecha) { celda.clearContent(); return; }
    const resto = Math.round((numero(celda.getValue()) - x.m) * 100) / 100;
    if (resto > 0) celda.setValue(resto); else celda.clearContent();
  });
}

// ---------------------------------------------------------------- utilidades

function exportar(libro) {
  SpreadsheetApp.flush();
  const url = "https://docs.google.com/spreadsheets/d/" + libro.getId() + "/export?format=xlsx";
  const r = UrlFetchApp.fetch(url, { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() } });
  return Utilities.base64Encode(r.getBlob().getBytes());
}

function columnaId(hoja) {
  const ancho = Math.max(hoja.getLastColumn(), 1);
  const titulos = hoja.getRange(1, 1, 1, ancho).getValues()[0];
  const i = titulos.indexOf(COLUMNA_ID);
  if (i >= 0) return i + 1;
  hoja.getRange(1, ancho + 1).setValue(COLUMNA_ID);
  return ancho + 1;
}

function buscarId(hoja, col, id) {
  if (hoja.getLastRow() < 2) return 0;
  const hallado = hoja.getRange(2, col, hoja.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return hallado ? hallado.getRow() : 0;
}

function primeraVacia(hoja) {
  const filas = hoja.getRange(1, 1, Math.max(hoja.getLastRow(), 1), 4).getValues();
  for (let i = filas.length - 1; i >= 0; i--) {
    if (filas[i].some(function (v) { return v !== "" && v !== null; })) return i + 2;
  }
  return 2;
}

function fecha(texto, libro) {
  // La fecha se arma en la zona horaria del libro (Lima): así el 9 de diciembre no aparece como 8.
  const zona = libro.getSpreadsheetTimeZone();
  const t = String(texto || "");
  return /^\\d{4}-\\d{2}-\\d{2}$/.test(t) ? Utilities.parseDate(t, zona, "yyyy-MM-dd")
    : Utilities.parseDate(Utilities.formatDate(new Date(), zona, "yyyy-MM-dd"), zona, "yyyy-MM-dd");
}

function numero(v) {
  if (typeof v === "number") return v;
  const n = parseFloat(String(v || "").replace(/[^0-9.,-]/g, "").replace(",", "."));
  return isNaN(n) ? 0 : n;
}

function plano(v) {
  return String(v || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").trim().toUpperCase();
}

function responder(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}`;
