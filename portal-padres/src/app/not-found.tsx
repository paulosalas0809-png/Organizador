import Link from "next/link";
export default function NoExiste() {
  return <main className="mx-auto max-w-md p-8 text-center"><h1 className="text-2xl font-bold">No encontramos esta página</h1><p className="my-4 text-suave">Puede que el enlace esté incompleto o que tu cuenta no tenga acceso.</p><Link className="btn btn-verde" href="/">Ir al inicio</Link></main>;
}
