import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useSesion } from './sesion.tsx';
import { Layout } from './components/Layout.tsx';
import { Aviso, PantallaCentrada, Cargando } from './components/ui.tsx';
import {
  CambiarPassword,
  ConfiguracionInicial,
  ElegirEmpresa,
  FaltaConfiguracion,
  Login,
  SinConexion,
} from './pages/Acceso.tsx';
import { Inicio } from './pages/Inicio.tsx';
import { MiEmpresa } from './pages/MiEmpresa.tsx';
import { Usuarios } from './pages/Usuarios.tsx';
import { Documentos } from './pages/Documentos.tsx';
import { PlanDeCuentas } from './pages/maestros/PlanDeCuentas.tsx';
import { Terceros } from './pages/maestros/Terceros.tsx';
import { Productos } from './pages/maestros/Productos.tsx';
import { Ventas } from './pages/ventas/Ventas.tsx';
import { FacturacionElectronica } from './pages/ventas/FacturacionElectronica.tsx';
import { NuevoDocumento } from './pages/ventas/NuevoDocumento.tsx';
import { DetalleDocumento } from './pages/ventas/DetalleDocumento.tsx';
import { Inventario } from './pages/inventario/Inventario.tsx';
import { KardexProducto } from './pages/inventario/Kardex.tsx';
import { Compras } from './pages/compras/Compras.tsx';
import { NuevaCompra } from './pages/compras/NuevaCompra.tsx';
import { DetalleCompra } from './pages/compras/DetalleCompra.tsx';
import { Contabilidad } from './pages/contabilidad/Contabilidad.tsx';
import { NuevoAsiento } from './pages/contabilidad/NuevoAsiento.tsx';
import { DetalleAsiento } from './pages/contabilidad/DetalleAsiento.tsx';
import { Reportes } from './pages/reportes/Reportes.tsx';
import { Trabajadores } from './pages/rrhh/Trabajadores.tsx';
import { FichaTrabajador } from './pages/rrhh/FichaTrabajador.tsx';
import { Remuneraciones } from './pages/rrhh/Remuneraciones.tsx';
import { Finiquito } from './pages/rrhh/Finiquito.tsx';
import { Portal } from './pages/portal/Portal.tsx';
import { PanelPractica } from './pages/practica/PanelPractica.tsx';
import { CasoPractico } from './pages/practica/CasoPractico.tsx';

export function App() {
  const { estado, sesion, cargando, errorConexion, recargar } = useSesion();
  const location = useLocation();

  if (cargando && !estado) {
    return (
      <PantallaCentrada>
        <Cargando />
      </PantallaCentrada>
    );
  }
  if (errorConexion || !estado) return <SinConexion mensaje={errorConexion ?? ''} reintentar={() => void recargar()} />;
  if (!estado.configurado) return <FaltaConfiguracion faltan={estado.faltan} />;
  if (estado.necesitaConfiguracionInicial && !sesion) return <ConfiguracionInicial />;
  if (!sesion) return <Login />;
  if (sesion.usuario.debeCambiarPassword) return <CambiarPassword obligatorio />;
  // Quien revisa el modo práctica (el profesor) parte en el panel, aunque no tenga empresa propia.
  if (!sesion.empresaActiva) return sesion.practica.revisa ? <PanelSinEmpresa /> : <ElegirEmpresa />;

  const esAdmin = sesion.empresaActiva.rol === 'administrador';
  const puedeContabilidad = esAdmin || sesion.empresaActiva.rol === 'contabilidad';
  const puedeRrhh = esAdmin || sesion.empresaActiva.rol === 'rrhh';

  // Quien entra solo como trabajador ve su portal y su cuenta, nada más.
  if (sesion.empresaActiva.rol === 'trabajador') {
    return (
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Portal />} />
          <Route path="configuracion/cuenta" element={<CambiarPassword />} />
          {sesion.practica.revisa && <Route path="practica" element={<PanelPractica />} />}
          <Route path="*" element={<Navigate to="/" />} />
        </Route>
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Inicio />} />
        <Route path="documentos" element={<Documentos />} />
        <Route path="maestros/plan-de-cuentas" element={<PlanDeCuentas />} />
        <Route path="maestros/clientes" element={<Terceros tipo="cliente" />} />
        <Route path="maestros/proveedores" element={<Terceros tipo="proveedor" />} />
        <Route path="maestros/productos" element={<Productos />} />
        <Route path="ventas" element={<Ventas />} />
        <Route path="ventas/nuevo" element={<NuevoDocumento key={location.search} />} />
        <Route path="ventas/facturacion" element={<FacturacionElectronica />} />
        <Route path="ventas/:id" element={<DetalleDocumento />} />
        <Route path="inventario" element={<Inventario />} />
        <Route path="inventario/kardex/:productoId" element={<KardexProducto />} />
        <Route path="compras" element={<Compras />} />
        <Route path="compras/nueva" element={<NuevaCompra key={location.search} />} />
        <Route path="compras/:id" element={<DetalleCompra />} />
        <Route path="contabilidad" element={puedeContabilidad ? <Contabilidad /> : <SinAcceso />} />
        <Route path="contabilidad/asientos/nuevo" element={puedeContabilidad ? <NuevoAsiento key={location.search} /> : <SinAcceso />} />
        <Route path="contabilidad/asientos/:id" element={puedeContabilidad ? <DetalleAsiento /> : <SinAcceso />} />
        <Route path="reportes" element={<Reportes contable={puedeContabilidad} />} />
        <Route path="rrhh" element={puedeRrhh ? <Trabajadores /> : <SinAcceso />} />
        <Route path="rrhh/:id" element={puedeRrhh ? <FichaTrabajador key={location.pathname} /> : <SinAcceso />} />
        <Route path="rrhh/:id/finiquito" element={puedeRrhh ? <Finiquito /> : <SinAcceso />} />
        <Route path="remuneraciones" element={puedeRrhh ? <Remuneraciones /> : <SinAcceso />} />
        {sesion.empresaActiva.esTrabajador && <Route path="mi-portal" element={<Portal />} />}
        <Route path="configuracion/empresa" element={esAdmin ? <MiEmpresa /> : <Navigate to="/" />} />
        <Route path="configuracion/usuarios" element={esAdmin ? <Usuarios /> : <Navigate to="/" />} />
        <Route path="configuracion/cuenta" element={<CambiarPassword />} />
        {sesion.empresaActiva.esPractica && <Route path="caso-practico" element={<CasoPractico />} />}
        {sesion.practica.revisa && <Route path="practica" element={<PanelPractica />} />}
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  );
}

/** Panel del modo práctica para quien no ha elegido empresa, como el profesor al entrar. */
function PanelSinEmpresa() {
  const { sesion, cerrarSesion } = useSesion();
  const propias = sesion?.empresas.filter((e) => !e.soloLectura) ?? [];
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <span className="font-semibold text-sky-800">ERP · Modo práctica</span>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="hidden text-slate-600 sm:inline">{sesion?.usuario.nombre}</span>
          <button className="boton-secundario" onClick={() => void cerrarSesion()}>
            Salir
          </button>
        </div>
      </header>
      <main className="space-y-6 p-4 md:p-8">
        {propias.length > 0 && <ElegirEmpresaEnLinea />}
        <PanelPractica />
      </main>
    </div>
  );
}

/** Botones para entrar a una empresa propia desde el panel. */
function ElegirEmpresaEnLinea() {
  const { sesion, cambiarEmpresa } = useSesion();
  const propias = sesion?.empresas.filter((e) => !e.soloLectura) ?? [];
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-slate-600">Tus empresas:</span>
      {propias.map((e) => (
        <button key={e.id} className="boton-secundario py-1" onClick={() => void cambiarEmpresa(e.id)}>
          {e.razonSocial}
        </button>
      ))}
    </div>
  );
}

function SinAcceso() {
  return <Aviso tipo="info">Tu rol en esta empresa no tiene acceso a esta sección. Pídeselo a un administrador.</Aviso>;
}
