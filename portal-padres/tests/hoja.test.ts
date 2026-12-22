import assert from "node:assert/strict";
import test from "node:test";
import { leerLibro, numero, type Libro } from "@/sheets/leerLibro";
import { MAPEO_INICIAL, type Mapeo } from "@/sheets/tipos";
import { cronograma, resumenPago, vencimiento } from "@/lib/pagos";
import { porCurso, promedio } from "@/lib/notas";

const mapeo: Mapeo = { ...MAPEO_INICIAL, grados: { ...MAPEO_INICIAL.grados, pestanas: ["4TO DE PRIMARIA"] }, apoderados: { ...MAPEO_INICIAL.apoderados, pestana: "APODERADOS" } };
const libro = (): Libro => ({
  " 4TO DE PRIMARIA ": [
    ["4TO P", 290], ["", "ALUMNO", "MATRICULA", "FECHA", "PAGO MENSUAL", "MARZO", "ABRIL", "SEIEMBRE", "DICIEMBRE", "AGOSTO"],
    [1, "Pérez  Soto Ana", 180, 46000, 270, 270, "S/ 100.00", "", 0], [2, "Rojas Peña Luis", 150, "", 280, "no asiste", 280], [3, "Sin Pensión Eva", 0, "", 0, 0], ["", "", "=SUMA"], ["", "MATRÍCULA 2027", 180], ["", "ALUMNO", "MONTO"], ["", "Perez Soto Ana", 180],
  ],
  "INGRESOS 2026 REGULAR": [
    ["FECHA", "NOMBRE DEL ALUMNO", "TIPO DE INGRESO", "IMPORTE", "GRADO ", "MES"],
    [46377, "PEREZ SOTO ANA", "BCP", 180, "4TO DE PRIMARIA", "MATRÍCULA 2027 - RENUEVA"], ["", "NIÑO NUEVO", "BCP", 200, "PRE", "Matricula 2027 - NUEVO"], ["", "ROJAS PEÑA LUIS", "BCP", 280, "4TO", "DICIEMBRE"], ["", "ANULADO UNO", "BCP", 0, "PRE", "MATRÍCULA 2027 - NUEVO"],
  ],
  APODERADOS: [["ALUMNO", "APODERADO", "DNI", "CELULAR"], ["Perez Soto Ana", "Eva Soto", 1234567, "900"], ["Rojas Peña Luis", "Sin DNI", "", ""]],
});

test("lee el libro con su forma real", () => {
  const d = leerLibro(libro(), mapeo);
  assert.deepEqual(d.alumnos.map((a) => a.nombre), ["Pérez Soto Ana", "Rojas Peña Luis", "Sin Pensión Eva"]);
  assert.deepEqual(d.matriculas.map((m) => [m.nombre, m.monto, m.fecha, m.tipo]), [["PEREZ SOTO ANA", 180, "2026-12-21", "Renueva"], ["NIÑO NUEVO", 200, "2026-12-21", "Alumno nuevo"]]);
  const ana = d.pensiones.filter((p) => p.nombre.startsWith("Pérez"));
  assert.deepEqual(ana.map((p) => [p.mes, p.monto, p.pagado]), [[3, 270, 270], [4, 270, 100], [8, 270, 0], [9, 270, 0], [12, 270, 0]]);
  assert.ok(!d.pensiones.some((p) => p.nombre.startsWith("Rojas") && p.mes === 3), "«no asiste» no genera deuda");
  assert.deepEqual(d.apoderados.map((a) => a.dni), ["01234567"]);
  assert.equal(d.avisos.length, 1);
});
test("si falta una pestaña o columna se detiene", () => {
  const l = libro(); delete l["INGRESOS 2026 REGULAR"];
  assert.throws(() => leerLibro(l, mapeo), /No encontré la pestaña/);
  const l2 = libro(); l2["INGRESOS 2026 REGULAR"][0][5] = "OTRA";
  assert.throws(() => leerLibro(l2, mapeo), /columna «MES»/);
});
test("reconoce una hoja que dice «Pagado»", () => {
  const m: Mapeo = { ...mapeo, apoderados: { ...mapeo.apoderados, pestana: "" }, matricula: { ...mapeo.matricula, pestana: "MATRICULA 2027", colAlumno: "ALUMNO", colMonto: "", colConcepto: "", colEstado: "ESTADO" } };
  const d = leerLibro({ ...libro(), "MATRICULA 2027": [["ALUMNO", "ESTADO"], ["Ana", "pagado"], ["Luis", "Pendiente"], ["Eva", "No pagado"]] }, m);
  assert.deepEqual(d.matriculas.map((x) => x.nombre), ["Ana"]);
});
test("números y fechas de vencimiento", () => {
  assert.equal(numero("S/ 1,250.50"), 1250.5);
  assert.equal(vencimiento(2027, 2, 0), "2027-02-28");
  assert.equal(vencimiento(2027, 4, 31), "2027-04-30");
});
test("estados de pago", () => {
  const f = [3, 4, 5, 6].map((mes) => ({ anio: 2027, mes, monto: 100, pagado: mes === 3 ? 100 : mes === 4 ? 40 : 0 })), a = { diaVencimiento: 0, diasProximo: 7, diasTolerancia: 0 };
  const c = cronograma(f, "2027-05-25", a);
  assert.deepEqual(c.map((x) => x.estado), ["pagada", "vencida", "porVencer", "pendiente"]);
  assert.deepEqual([resumenPago(c).estado, resumenPago(c).vencido], ["deuda", 60]);
  assert.equal(cronograma(f, "2027-04-30", a)[1].estado, "porVencer");
  assert.equal(cronograma(f, "2027-05-03", { ...a, diasTolerancia: 5 })[1].estado, "porVencer");
});
test("promedios ponderados", () => {
  assert.equal(promedio([{ nota: 10, peso: 1, tipo: "practica" }, { nota: 16, peso: 3, tipo: "bimestral" }]), 14.5);
  assert.equal(promedio([{ nota: 10, peso: 1, tipo: "practica" }, { nota: 17, peso: 1, tipo: "final" }]), 17);
  assert.deepEqual(porCurso([]), []);
});

test("adaptador de Google: firma, pide solo lectura y no filtra la clave", async () => {
  const { generateKeyPairSync, createVerify } = await import("node:crypto");
  const { adaptadorGoogle, estadoCredencial } = await import("@/sheets/google");
  const k = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.GOOGLE_SHEET_ID = "hoja-1";
  process.env.GOOGLE_CREDENCIALES_JSON = JSON.stringify({ client_email: "portal@x.iam.gserviceaccount.com", private_key: k.privateKey.export({ type: "pkcs8", format: "pem" }) });
  const original = globalThis.fetch, pedidos: string[] = [];
  let estado = 200;
  globalThis.fetch = (async (u: string, o: RequestInit) => {
    pedidos.push(String(u));
    if (String(u).includes("oauth2")) {
      const [h, c, f] = (o.body as URLSearchParams).get("assertion")!.split(".");
      assert.ok(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(k.publicKey, f, "base64url"));
      assert.match(JSON.parse(Buffer.from(c, "base64url").toString()).scope, /spreadsheets\.readonly$/);
      return Response.json({ access_token: "t", expires_in: 3600 });
    }
    if (estado !== 200) return new Response("", { status: estado });
    const l = libro();
    return Response.json(String(u).includes("batchGet") ? { valueRanges: Object.values(l).map((values) => ({ values })) } : { sheets: Object.keys(l).map((title) => ({ properties: { title } })) });
  }) as typeof fetch;
  try {
    const d = await adaptadorGoogle(mapeo).leer();
    assert.equal(d.matriculas.length, 2);
    assert.ok(new URL(pedidos.at(-1)!).searchParams.getAll("ranges").some((r) => r.startsWith("' 4TO")), "usa el nombre exacto de la pestaña, con sus espacios");
    assert.equal(pedidos.length, 3);
    estado = 403;
    await assert.rejects(adaptadorGoogle(mapeo).leer(), /Comparte el libro \(como Lector\)/);
    assert.doesNotMatch(JSON.stringify(estadoCredencial()), /PRIVATE/);
  } finally { globalThis.fetch = original; }
});
