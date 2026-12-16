import { useState } from 'react';
import { api, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Titulo } from '../../components/ui.tsx';
import { Revisiones, TablaAvance } from './Avance.tsx';
import { CASO_NOVIEMBRE, EMPRESA_PRACTICA } from '../../../../shared/practica.ts';

function fecha(iso: string): string {
  const [a, m, d] = iso.split('-');
  return `${d}-${m}-${a}`;
}

/** Instrucciones del caso de noviembre, avance y revisiones, dentro de una empresa de práctica. */
export function CasoPractico() {
  const { sesion, recargar } = useSesion();
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const empresa = sesion?.empresaActiva;
  if (!sesion || !empresa) return null;
  if (!empresa.esPractica) {
    return <Aviso tipo="info">Esta empresa no es de práctica. El caso práctico está en la empresa de práctica de cada alumno.</Aviso>;
  }
  const revisando = Boolean(empresa.soloLectura);
  const puedeReiniciar = !revisando && (empresa.rol === 'administrador' || sesion.practica.gestor);

  async function reiniciar() {
    if (!confirm('¿Reiniciar tu empresa? Se borra todo lo que registraste y vuelve a los datos de ejemplo. Las revisiones del profesor se conservan.')) {
      return;
    }
    setError(null);
    setAviso(null);
    try {
      await api.post(`/practica/empresas/${empresa!.id}/reiniciar`);
      setAviso('Tu empresa volvió a los datos de ejemplo. Puedes empezar el caso de nuevo.');
      setVersion((v) => v + 1);
      await recargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <div className="max-w-5xl space-y-6">
      <Titulo
        descripcion={
          revisando
            ? `Caso de ${empresa.alumno ?? 'el alumno'}. Estás mirando: no puedes cambiar sus datos.`
            : 'Registra en el ERP los movimientos de noviembre 2026, en orden. Abajo ves qué cifras ya cuadran con la solución.'
        }
      >
        Caso práctico: noviembre 2026
      </Titulo>

      {error && <Aviso>{error}</Aviso>}
      {aviso && <Aviso tipo="exito">{aviso}</Aviso>}

      <section className="tarjeta space-y-3 text-sm">
        <h2 className="font-medium">Antes de empezar</h2>
        <p>
          Trabajas en <strong>{EMPRESA_PRACTICA.razonSocial}</strong>, una librería y distribuidora ficticia de{' '}
          {EMPRESA_PRACTICA.ciudad}. Ya tiene cargados el plan de cuentas, los clientes, los proveedores, los productos, el
          inventario inicial en la bodega principal y el asiento de apertura del 01-11-2026.
        </p>
        <p>
          Todo es ficticio: los documentos que emitas dicen “documento de práctica” y no tienen validez tributaria. La
          facturación electrónica funciona solo en modo simulación. En los documentos del caso la empresa aparece con el RUT{' '}
          {EMPRESA_PRACTICA.rutDelCaso}; en el ERP tu empresa tiene otro RUT ficticio ({empresa.rut}), y eso está bien.
        </p>
        <p>Al final, centraliza noviembre en Contabilidad y revisa el libro de IVA, el balance y el estado de resultados.</p>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Movimientos</h2>
        <ol className="space-y-2">
          {CASO_NOVIEMBRE.map((p) => (
            <li key={p.n} className="tarjeta flex gap-4 p-4 text-sm">
              <span className="w-6 shrink-0 text-right font-semibold text-slate-400">{p.n}</span>
              <div className="space-y-1">
                <p className="text-xs text-slate-500">{fecha(p.fecha)}</p>
                <p>{p.texto}</p>
                <p className="text-xs text-sky-800">{p.pantalla}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">{revisando ? 'Avance del alumno' : 'Tu avance'}</h2>
        <TablaAvance key={version} empresaId={empresa.id} conEsperado={sesion.practica.revisa} />
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Revisiones del profesor</h2>
        <Revisiones empresaId={empresa.id} puedeRevisar={sesion.practica.revisa} />
      </section>

      {puedeReiniciar && (
        <section className="tarjeta space-y-2">
          <h2 className="font-medium">Empezar de nuevo</h2>
          <p className="text-sm text-slate-600">
            Borra todo lo que registraste y deja la empresa como al principio, con los datos de ejemplo.
          </p>
          <button className="boton-secundario text-red-700" onClick={() => void reiniciar()}>
            Reiniciar mi empresa
          </button>
        </section>
      )}
    </div>
  );
}
