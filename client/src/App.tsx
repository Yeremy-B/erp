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
  if (!sesion.empresaActiva) return <ElegirEmpresa />;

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
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  );
}

function SinAcceso() {
  return <Aviso tipo="info">Tu rol en esta empresa no tiene acceso a esta sección. Pídeselo a un administrador.</Aviso>;
}
