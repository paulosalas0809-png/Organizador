# Portal de Padres 2027

App web para familias y personal del colegio. Es independiente del sistema administrativo: solo **lee** el libro de Google Sheets y guarda lo suyo (usuarios, QR, notas, incidencias, aceptaciones y auditoría) en su propia base de datos.

## Abrirla en tu computadora

1. Instala [Node.js LTS](https://nodejs.org).
2. En Windows, doble clic en `iniciar.bat`. En cualquier sistema: `npm install`, `npm run build` y `npm start`.
3. Abre http://localhost:3000. Arranca en modo Demo, con datos inventados y el calendario adelantado al 25 de mayo de 2027.

`npm run demo:reiniciar` (con la app cerrada) devuelve la Demo a su estado inicial. `npm test` corre las pruebas.

## Conectar tu Google Sheets

1. En [Google Cloud](https://console.cloud.google.com) activa **Google Sheets API** y crea una **cuenta de servicio**. En ella, «Claves → Agregar clave → JSON» descarga un archivo. Es secreto: no lo compartas ni lo subas a GitHub.
2. En tu libro, **Compartir** con el correo de esa cuenta (termina en `gserviceaccount.com`) como **Lector**.
3. Copia `.env.example` como `.env` y llena `MODO=real`, `APP_SECRET`, `ADMIN_USUARIO`, `ADMIN_CLAVE`, `GOOGLE_SHEET_ID` y `GOOGLE_CREDENCIALES_ARCHIVO`.
4. Reinicia, entra como Admin y en **Google Sheets** pulsa «Probar conexión» y luego «Sincronizar ahora».

Las pestañas y columnas se cambian en esa misma pantalla. De fábrica:

| Dato | De dónde sale |
|---|---|
| Alumnos y pensiones | Una pestaña por grado: `ALUMNO`, `PAGO…` y una columna por mes |
| Matrícula 2027 | `INGRESOS 2026 REGULAR`: filas cuyo `MES` contiene «MATRÍCULA 2027» |
| Apoderados | Se registran en el panel, o en una pestaña con `ALUMNO`, `APODERADO`, `DNI`, `CELULAR` |

Un alumno se reconoce por su nombre: debe estar escrito igual en todas las pestañas. Si Google falla o falta una columna, el portal conserva la última lectura buena y avisa en el panel.

## Publicarla

- **Railway:** servicio nuevo desde este repositorio con *Root Directory* `portal-padres`, un volumen en `/data`, `DATABASE_URL=file:/data/portal.db` y las demás variables de `.env.example`. **Sin volumen se pierden los datos en cada publicación.**
- **Vercel:** *Root Directory* `portal-padres` y una base [Turso](https://turso.tech) en `DATABASE_URL` y `DATABASE_AUTH_TOKEN`.

En ambos define `APP_URL` con la dirección final: es la que llevan los QR.

## Cómo está hecha

Next.js, TypeScript, Tailwind y SQLite/Turso con Drizzle.

- `src/sheets/sheetsAdapter.ts`: única puerta a la hoja; `leerLibro.ts` traduce las celdas y `sincronizar.ts` guarda la copia local.
- `src/lib/qr.ts`: emisión, activación y revocación. El QR lleva un identificador al azar firmado, detrás del `#`, para que no quede en registros del servidor.
- `src/lib/permisos.ts` y `src/lib/sesion.ts`: roles y control de acceso. Toda acción del servidor empieza por `exigir(...)` o por comprobar el vínculo del padre con el alumno.
- `src/db/schema.ts`: tablas. Tras cambiarlas, `npm run db:generate`; se aplican solas al arrancar.
