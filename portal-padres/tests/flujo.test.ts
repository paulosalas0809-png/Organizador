// Flujo completo sobre una base temporal: pago → desbloqueo → activación → lectura → «Enterado» → revocación.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { and, eq } from "drizzle-orm";

process.env.MODO = "demo";
process.env.DATABASE_URL = `file:${path.join(mkdtempSync(path.join(tmpdir(), "portal-")), "t.db")}`;

const actor = { nombre: "Prueba", rol: "gerente" };
const PIN = "739164";

test("flujo principal", async (t) => {
  const { getDb } = await import("@/db");
  const { apoderados, codigosQr, auditoria, matriculas, sesiones } = await import("@/db/schema");
  const { sincronizar } = await import("@/sheets/sincronizar");
  const { leerHojaDemo, guardarHojaDemo } = await import("@/sheets/demo");
  const qr = await import("@/lib/qr");
  const { guardarValor } = await import("@/lib/ajustes");
  const db = await getDb();
  await sincronizar();

  await t.test("sin matrícula pagada no hay QR", async () => { await assert.rejects(qr.emitirQr("ap-julia", actor), /bloqueado/); });
  await t.test("el pago en la hoja lo desbloquea", async () => {
    const h = await leerHojaDemo(), th = h.alumnos[4];
    await guardarHojaDemo({ ...h, matriculas: [...h.matriculas, { nombre: th.nombre.toUpperCase(), grado: th.grado, monto: 180, fecha: "2027-05-25", tipo: "Renueva" }] });
    assert.equal((await sincronizar()).matriculas, 5);
    assert.ok(await qr.estaHabilitado("ap-julia"));
  });
  let token = "", id = "";
  await t.test("el token no lleva datos personales y no se puede falsificar", async () => {
    id = (await qr.emitirQr("ap-julia", actor)).id;
    token = await qr.tokenDe(id);
    assert.doesNotMatch(token, /00000004|julia|thiago/i);
    await assert.rejects(qr.activarQr(`${id}.${"A".repeat(43)}`, "00000004", PIN, "x"), /no es válido/);
    await assert.rejects(qr.activarQr("AAAAA-AAAAA", "00000004", PIN, "x"), /no es válido/);
  });
  await t.test("DNI equivocado y PIN débil se rechazan", async () => {
    await assert.rejects(qr.activarQr(token, "99999999", PIN, "x"), /quedan 4/);
    for (const p of ["123456", "111111", "000000", "12345"]) await assert.rejects(qr.activarQr(token, "00000004", p, "x"), /PIN/);
  });
  await t.test("dos activaciones a la vez: solo entra una", async () => {
    const r = await Promise.allSettled([qr.activarQr(token, "00000004", PIN, "x"), qr.activarQr(token, "00000004", "550918", "x")]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    await assert.rejects(qr.activarQr(token, "00000004", PIN, "x"), /ya fue usado/);
  });
  await t.test("revocar corta sesiones, PIN y código", async () => {
    await db.insert(sesiones).values({ id: "s", apoderadoId: "ap-julia", creada: 1, expira: Date.now() + 1e6 });
    await qr.revocarAcceso("ap-julia", actor, "perdido");
    assert.equal((await db.select().from(sesiones).where(eq(sesiones.apoderadoId, "ap-julia"))).length, 0);
    assert.equal((await db.query.apoderados.findFirst({ where: eq(apoderados.id, "ap-julia") }))!.pinHash, null);
    await assert.rejects(qr.activarQr(token, "00000004", PIN, "x"), /no es válido/);
    await assert.rejects(qr.ingresarPadre("00000004", PIN, "x"), /no coinciden/);
  });
  await t.test("el código de respaldo activa el QR nuevo; con cinco fallos se bloquea", async () => {
    const n = await qr.emitirQr("ap-julia", actor), codigo = await qr.codigoDe(n.id);
    assert.equal(await qr.activarQr(codigo.toLowerCase().replace("-", " "), "00000004", PIN, "y"), "ap-julia");
    assert.equal(await qr.ingresarPadre("00000004", PIN, "y"), "ap-julia");
    const c = await qr.emitirQr("ap-carlos", actor), tk = await qr.tokenDe(c.id);
    const r = await Promise.allSettled(Array.from({ length: 12 }, () => qr.activarQr(tk, "1", PIN, "z")));
    assert.ok(r.every((x) => x.status === "rejected"));
    await assert.rejects(qr.activarQr(tk, "00000002", PIN, "z"), /no es válido/);
    assert.equal((await db.query.codigosQr.findFirst({ where: eq(codigosQr.id, c.id) }))!.estado, "revocado");
  });
  await t.test("activación con PIN del colegio", async () => {
    await guardarValor("general", { activacion: "pin" });
    const n = await qr.emitirQr("ap-carlos", actor), tk = await qr.tokenDe(n.id);
    assert.match(n.pin!, /^\d{6}$/);
    await assert.rejects(qr.activarQr(tk, "00000002", PIN, "w"), /PIN del colegio/);
    assert.equal(await qr.activarQr(tk, n.pin!, PIN, "w"), "ap-carlos");
  });
  await t.test("muchos PIN equivocados bloquean el ingreso", async () => {
    for (let i = 0; i < 5; i++) await assert.rejects(qr.ingresarPadre("00000001", "000001", "v"), /no coinciden/);
    await assert.rejects(qr.ingresarPadre("00000001", "482715", "v"), /Demasiados/);
  });
  await t.test("una lectura fallida conserva lo anterior", async () => {
    const h = await leerHojaDemo();
    await guardarHojaDemo({ ...h, alumnos: [] });
    const s = await sincronizar();
    assert.match(s.error, /ningún alumno/);
    assert.ok(s.ultimaBuena);
    assert.equal((await db.select().from(matriculas).where(and(eq(matriculas.estadoHoja, "pagada")))).length, 5);
  });
  await t.test("todo quedó en la auditoría", async () => {
    const a = (await db.select().from(auditoria)).map((x) => x.accion);
    for (const x of ["Generó código QR", "Activó su acceso", "Revocó acceso QR", "Bloqueó un QR por intentos fallidos", "Matrícula pagada según la hoja"]) assert.ok(a.includes(x), x);
  });
});
