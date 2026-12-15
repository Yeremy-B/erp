import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { Aviso, Cargando, Titulo } from '../../components/ui.tsx';
import { formatearCantidad, formatearPesos } from '../../../../shared/formato.ts';
import { TablaMovimientos, type Bodega, type Movimiento } from './Inventario.tsx';

interface Kardex {
  producto: { id: number; codigo: string; nombre: string; unidad: string; tipo: string };
  movimientos: (Movimiento & { saldo: number; saldoValor: number })[];
}

/** Movimientos de un producto en orden, con el saldo después de cada uno. */
export function KardexProducto() {
  const { productoId } = useParams();
  const [bodegas, setBodegas] = useState<Bodega[]>([]);
  const [bodegaId, setBodegaId] = useState('');
  const [datos, setDatos] = useState<Kardex | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<Bodega[]>('/inventario/bodegas').then(setBodegas).catch(() => setBodegas([]));
  }, []);
  useEffect(() => {
    api
      .get<Kardex>(`/inventario/kardex/${productoId}${bodegaId ? `?bodegaId=${bodegaId}` : ''}`)
      .then(setDatos)
      .catch((err) => setError(mensajeDeError(err)));
  }, [productoId, bodegaId]);

  if (error) return <Aviso>{error}</Aviso>;
  if (!datos) return <Cargando />;
  const ultimo = datos.movimientos.at(-1);
  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion={bodegaId ? 'Saldo de la bodega elegida.' : 'Saldo sumando todas las bodegas.'}>
        Kardex de {datos.producto.codigo} {datos.producto.nombre}
      </Titulo>
      <div className="flex flex-wrap items-center gap-4">
        <select className="campo w-52" value={bodegaId} onChange={(e) => setBodegaId(e.target.value)}>
          <option value="">Todas las bodegas</option>
          {bodegas.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nombre}
            </option>
          ))}
        </select>
        {ultimo && (
          <p className="text-sm text-slate-700">
            Saldo: <strong>{formatearCantidad(ultimo.saldo)} {datos.producto.unidad}</strong>, valorizado en{' '}
            <strong>{formatearPesos(ultimo.saldoValor)}</strong>
          </p>
        )}
      </div>
      {datos.movimientos.length === 0 ? (
        <p className="text-sm text-slate-500">Este producto no tiene movimientos{bodegaId ? ' en esa bodega' : ''}.</p>
      ) : (
        <TablaMovimientos movimientos={datos.movimientos} saldos />
      )}
      <Link className="text-sm text-sky-700 hover:underline" to="/inventario">
        ← Volver a inventario
      </Link>
    </div>
  );
}
