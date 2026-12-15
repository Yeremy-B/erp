import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';
import { formatearPesos } from '../../../shared/formato.ts';
import { nombrePeriodo } from '../../../shared/contabilidad.ts';
import { useSesion } from '../sesion.tsx';
import { NOMBRE_ROL } from '../../../shared/roles.ts';
import { formatearRut } from '../../../shared/rut.ts';
import { Titulo } from '../components/ui.tsx';

export function Inicio() {
  const { sesion } = useSesion();
  if (!sesion?.empresaActiva) return null;
  const empresa = sesion.empresaActiva;
  return (
    <div className="max-w-4xl">
      <Titulo>Hola, {sesion.usuario.nombre.split(' ')[0]}</Titulo>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="tarjeta">
          <p className="text-sm text-slate-500">Empresa activa</p>
          <p className="mt-1 text-lg font-semibold">{empresa.razonSocial}</p>
          <p className="text-sm text-slate-600">RUT {formatearRut(empresa.rut)}</p>
        </div>
        <div className="tarjeta">
          <p className="text-sm text-slate-500">Tu rol</p>
          <p className="mt-1 text-lg font-semibold">{NOMBRE_ROL[empresa.rol]}</p>
          <Link to="/documentos" className="mt-2 inline-block text-sm text-sky-700 underline">
            Ir a documentos
          </Link>
        </div>
      </div>
      <Tablero />
      <div className="tarjeta mt-4">
        <p className="font-medium text-slate-900">Primeros pasos</p>
        <p className="mt-1 text-sm text-slate-600">Carga los datos maestros; ventas, compras y contabilidad los usan.</p>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
          <li>
            <Link to="/maestros/plan-de-cuentas" className="text-sky-700 underline">
              Plan de cuentas
            </Link>{' '}
            desde Excel o con el plan base
          </li>
          <li>
            <Link to="/maestros/clientes" className="text-sky-700 underline">
              Clientes
            </Link>{' '}
            y{' '}
            <Link to="/maestros/proveedores" className="text-sky-700 underline">
              proveedores
            </Link>
          </li>
          <li>
            <Link to="/maestros/productos" className="text-sky-700 underline">
              Productos y servicios
            </Link>
          </li>
        </ol>
      </div>
    </div>
  );
}

interface DatosTablero {
  periodo: string;
  ventasMes: { neto: number; documentos: number };
  comprasMes: { neto: number; documentos: number };
  porCobrar: { total: number; vencido: number; documentos: number };
  porPagar: { total: number; vencido: number; documentos: number };
}

/** Cifras del mes y saldos abiertos. Si no cargan, la página sigue sin ellas. */
function Tablero() {
  const [datos, setDatos] = useState<DatosTablero | null>(null);
  useEffect(() => {
    api
      .get<DatosTablero>('/reportes/tablero')
      .then(setDatos)
      .catch(() => setDatos(null));
  }, []);
  if (!datos) return null;
  const mes = nombrePeriodo(datos.periodo).toLowerCase();
  const tarjetas: { titulo: string; valor: number; detalle: string; vencido?: number; a: string }[] = [
    { titulo: `Ventas de ${mes}`, valor: datos.ventasMes.neto, detalle: `Neto, ${datos.ventasMes.documentos} documentos`, a: '/reportes' },
    { titulo: `Compras de ${mes}`, valor: datos.comprasMes.neto, detalle: `Neto, ${datos.comprasMes.documentos} documentos`, a: '/reportes?ver=compras' },
    { titulo: 'Por cobrar', valor: datos.porCobrar.total, detalle: `${datos.porCobrar.documentos} facturas`, vencido: datos.porCobrar.vencido, a: '/reportes?ver=cobrar' },
    { titulo: 'Por pagar', valor: datos.porPagar.total, detalle: `${datos.porPagar.documentos} facturas`, vencido: datos.porPagar.vencido, a: '/reportes?ver=pagar' },
  ];
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {tarjetas.map((t) => (
        <Link key={t.titulo} to={t.a} className="tarjeta block hover:border-sky-300">
          <p className="text-sm text-slate-500">{t.titulo}</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{formatearPesos(t.valor)}</p>
          <p className="text-xs text-slate-500">
            {t.detalle}
            {t.vencido ? <span className="text-red-700"> · {formatearPesos(t.vencido)} vencido</span> : null}
          </p>
        </Link>
      ))}
    </div>
  );
}

export function Proximamente({ titulo }: { titulo: string }) {
  return (
    <div className="max-w-2xl">
      <Titulo>{titulo}</Titulo>
      <div className="tarjeta text-sm text-slate-600">Próximamente. Este módulo llega en una de las siguientes etapas.</div>
    </div>
  );
}
