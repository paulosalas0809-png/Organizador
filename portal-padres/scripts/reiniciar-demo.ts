// Borra SOLO la base de ejemplo local. La base real (portal.db o DATABASE_URL) nunca se toca.
import { rmSync } from "node:fs";
for (const f of ["demo.db", "demo.db-wal", "demo.db-shm"]) rmSync(`datos/${f}`, { force: true });
console.log("Demo reiniciada. Vuelve a abrir la app con: npm start");
