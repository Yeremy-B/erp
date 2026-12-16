import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useSesion } from '../sesion.tsx';
import { NOMBRE_ROL, type Rol } from '../../../shared/roles.ts';
import { mensajeDeError } from '../api.ts';

interface Enlace {
  a: string;
  texto: string;
  soloAdmin?: boolean;
  /** Si está, solo estos roles ven el enlace. */
  roles?: Rol[];
}

const MENU: { titulo?: string; enlaces: Enlace[] }[] = [
  { enlaces: [{ a: '/', texto: 'Inicio' }, { a: '/documentos', texto: 'Documentos' }] },
  {
    titulo: 'Maestros',
    enlaces: [
      { a: '/maestros/plan-de-cuentas', texto: 'Plan de cuentas' },
      { a: '/maestros/clientes', texto: 'Clientes' },
      { a: '/maestros/proveedores', texto: 'Proveedores' },
      { a: '/maestros/productos', texto: 'Productos y servicios' },
    ],
  },
  {
    titulo: 'Gestión',
    enlaces: [
      { a: '/ventas', texto: 'Ventas' },
      { a: '/ventas/facturacion', texto: 'Facturación electrónica' },
      { a: '/inventario', texto: 'Inventario' },
      { a: '/compras', texto: 'Compras' },
      { a: '/contabilidad', texto: 'Contabilidad', roles: ['administrador', 'contabilidad'] },
      { a: '/reportes', texto: 'Reportes' },
      { a: '/rrhh', texto: 'Recursos humanos', roles: ['administrador', 'rrhh'] },
      { a: '/remuneraciones', texto: 'Remuneraciones', roles: ['administrador', 'rrhh'] },
    ],
  },
  {
    titulo: 'Configuración',
    enlaces: [
      { a: '/configuracion/empresa', texto: 'Mi empresa', soloAdmin: true },
      { a: '/configuracion/usuarios', texto: 'Usuarios', soloAdmin: true },
      { a: '/configuracion/cuenta', texto: 'Mi cuenta' },
    ],
  },
];

export function Layout() {
  const { sesion, cerrarSesion, cambiarEmpresa } = useSesion();
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!sesion?.empresaActiva) return null;
  const esAdmin = sesion.empresaActiva.rol === 'administrador';
  const menu: typeof MENU =
    sesion.empresaActiva.rol === 'trabajador'
      ? [{ enlaces: [{ a: '/', texto: 'Mi portal' }, { a: '/configuracion/cuenta', texto: 'Mi cuenta' }] }]
      : sesion.empresaActiva.esTrabajador
        ? [{ enlaces: [...MENU[0]!.enlaces, { a: '/mi-portal', texto: 'Mi portal' }] }, ...MENU.slice(1)]
        : MENU;

  return (
    <div className="min-h-screen md:flex">
      <aside
        className={`${menuAbierto ? 'block' : 'hidden'} border-b border-slate-200 bg-white md:block md:min-h-screen md:w-60 md:shrink-0 md:border-r md:border-b-0`}
      >
        <div className="hidden px-5 py-5 text-lg font-semibold text-sky-800 md:block">ERP</div>
        <nav className="space-y-5 px-3 pb-6 md:pt-0 pt-3">
          {menu.map((grupo, i) => (
            <div key={i}>
              {grupo.titulo && (
                <p className="px-2 pb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">{grupo.titulo}</p>
              )}
              <ul className="space-y-0.5">
                {grupo.enlaces
                  .filter((e) => (!e.soloAdmin || esAdmin) && (!e.roles || e.roles.includes(sesion.empresaActiva!.rol)))
                  .map((e) => (
                    <li key={e.a}>
                      <NavLink
                        to={e.a}
                        end={e.a === '/'}
                        onClick={() => setMenuAbierto(false)}
                        className={({ isActive }) =>
                          `block rounded-md px-2 py-1.5 text-sm ${isActive ? 'bg-sky-50 font-medium text-sky-800' : 'text-slate-700 hover:bg-slate-100'}`
                        }
                      >
                        {e.texto}
                      </NavLink>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <button
            className="boton-secundario px-3 md:hidden"
            onClick={() => setMenuAbierto((v) => !v)}
            aria-expanded={menuAbierto}
            aria-label="Abrir menú"
          >
            ☰
          </button>
          {sesion.empresas.length > 1 ? (
            <select
              className="campo w-auto max-w-xs"
              value={sesion.empresaActiva.id}
              aria-label="Empresa activa"
              onChange={(e) => cambiarEmpresa(Number(e.target.value)).catch((err) => setError(mensajeDeError(err)))}
            >
              {sesion.empresas.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.razonSocial}
                </option>
              ))}
            </select>
          ) : (
            <span className="font-medium">{sesion.empresaActiva.razonSocial}</span>
          )}
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-slate-600 sm:inline">
              {sesion.usuario.nombre} · {NOMBRE_ROL[sesion.empresaActiva.rol]}
            </span>
            <button className="boton-secundario" onClick={() => void cerrarSesion()}>
              Salir
            </button>
          </div>
          {error && <p className="w-full text-sm text-red-600">{error}</p>}
        </header>
        <main className="flex-1 p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
