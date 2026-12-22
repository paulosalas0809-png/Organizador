import { mkdirSync } from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import * as esquema from "./schema";
import { modo, urlBase } from "@/lib/entorno";

export type Db = LibSQLDatabase<typeof esquema>;

async function abrir(): Promise<Db> {
  const url = urlBase();
  if (url.startsWith("file:")) mkdirSync(path.dirname(path.resolve(url.slice(5))), { recursive: true });
  const cliente = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
  if (url.startsWith("file:")) await cliente.execute("PRAGMA journal_mode = WAL");
  await cliente.execute("PRAGMA foreign_keys = ON");
  const db = drizzle(cliente, { schema: esquema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const { sembrar } = await import("./semilla");
  await sembrar(db, modo());
  return db;
}

const global_ = globalThis as unknown as { __portalDb?: Promise<Db> };

/** Conexión única. Al abrir crea las tablas que falten y, en Demo, los datos de ejemplo. */
export function getDb(): Promise<Db> {
  global_.__portalDb ??= abrir().catch((e) => {
    global_.__portalDb = undefined;
    throw e;
  });
  return global_.__portalDb;
}
