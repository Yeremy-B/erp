import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Campo, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearDia, formatearFecha } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { formatearTamano } from '../../../../shared/documentos.ts';
import {
  NOMBRE_AFP,
  NOMBRE_CATEGORIA_TRABAJADOR,
  NOMBRE_ESTADO_CONTRATO,
  NOMBRE_ESTADO_VACACION,
  NOMBRE_SALUD,
  NOMBRE_TIPO_CONTRATO,
  NOMBRE_TIPO_CUENTA_BANCO,
  nombreCompleto,
  type Afp,
  type CategoriaDocumentoTrabajador,
  type EstadoContrato,
  type SistemaSalud,
  type TipoContrato,
  type TipoCuentaBanco,
} from '../../../../shared/rrhh.ts';
import { TarjetasSaldo } from '../rrhh/FichaTrabajador.tsx';
import type { DocumentoTrabajador, Saldo, Vacacion } from '../rrhh/tipos.ts';

interface Yo {
  rut: string;
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string | null;
  fechaNacimiento: string | null;
  nacionalidad: string;
  direccion: string | null;
  comuna: string | null;
  ciudad: string | null;
  telefono: string | null;
  email: string | null;
  cargo: string | null;
  area: string | null;
  fechaIngreso: string;
  afp: Afp | null;
  salud: SistemaSalud;
  isapre: string | null;
  banco: string | null;
  tipoCuentaBanco: TipoCuentaBanco | null;
  numeroCuentaBanco: string | null;
  estado: 'activo' | 'desvinculado';
  fechaTermino: string | null;
  vacaciones: Saldo;
}

interface ContratoPortal {
  id: number;
  tipo: TipoContrato;
  estado: EstadoContrato;
  fechaInicio: string;
  fechaTermino: string | null;
  cargo: string;
  tieneFirmado: boolean;
}

const dias = (n: number) => String(n).replace('.', ',');

/** Portal del trabajador: su ficha, sus documentos y contratos, y sus vacaciones. */
export function Portal() {
  const { sesion } = useSesion();
  const [yo, setYo] = useState<Yo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .get<Yo>('/portal/yo')
      .then(setYo)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargar, [cargar]);

  if (error) return <Aviso>{error}</Aviso>;
  if (!yo) return <Cargando />;
  return (
    <div className="max-w-5xl space-y-8">
      <Titulo descripcion={`${sesion?.empresaActiva?.razonSocial ?? ''} · ${yo.cargo ?? 'Sin cargo'}`}>Hola, {yo.nombres}</Titulo>
      <Vacaciones alCambiar={cargar} />
      <Documentos />
      <Contratos />
      <MiFicha yo={yo} />
    </div>
  );
}

function Vacaciones({ alCambiar }: { alCambiar: () => void }) {
  const [datos, setDatos] = useState<{ saldo: Saldo; lista: Vacacion[] } | null>(null);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [comentario, setComentario] = useState('');
  const [calculo, setCalculo] = useState<{ dias: number; avisos: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .get<{ saldo: Saldo; lista: Vacacion[] }>('/portal/vacaciones')
      .then(setDatos)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargar, [cargar]);

  useEffect(() => {
    if (!desde || !hasta || hasta < desde) {
      setCalculo(null);
      return;
    }
    let vigente = true;
    api
      .get<{ dias: number; avisos: string[] }>(`/portal/vacaciones/dias?desde=${desde}&hasta=${hasta}`)
      .then((r) => vigente && setCalculo(r))
      .catch(() => vigente && setCalculo(null));
    return () => {
      vigente = false;
    };
  }, [desde, hasta]);

  async function pedir(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setListo(null);
    try {
      const r = await api.post<{ dias: number }>('/portal/vacaciones', { desde, hasta, comentario });
      setListo(`Pediste ${dias(r.dias)} días hábiles. Te avisaremos cuando RR.HH. los apruebe.`);
      setDesde('');
      setHasta('');
      setComentario('');
      cargar();
      alCambiar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function anular(v: Vacacion) {
    if (!window.confirm('¿Retirar esta solicitud?')) return;
    try {
      await api.post(`/portal/vacaciones/${v.id}/anular`);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold text-slate-900">Vacaciones</h2>
      {!datos ? (
        <Cargando />
      ) : (
        <>
          <TarjetasSaldo saldo={datos.saldo} />
          <form onSubmit={pedir} className="tarjeta grid gap-4 sm:grid-cols-4 sm:items-end">
            <Campo etiqueta="Desde" type="date" required value={desde} onChange={(e) => setDesde(e.target.value)} />
            <Campo
              etiqueta="Hasta"
              type="date"
              required
              min={desde}
              value={hasta}
              ayuda={calculo ? `${dias(calculo.dias)} días hábiles` : undefined}
              onChange={(e) => setHasta(e.target.value)}
            />
            <Campo etiqueta="Comentario (opcional)" maxLength={500} value={comentario} onChange={(e) => setComentario(e.target.value)} />
            <button className="boton" disabled={!calculo?.dias}>
              Pedir vacaciones
            </button>
            {calculo?.avisos.map((a) => (
              <p key={a} className="text-xs text-amber-700 sm:col-span-4">
                {a}
              </p>
            ))}
          </form>
          {error && <Aviso>{error}</Aviso>}
          {listo && <Aviso tipo="exito">{listo}</Aviso>}
          {datos.lista.length > 0 && (
            <ul className="tarjeta divide-y divide-slate-100 p-0">
              {datos.lista.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <span>
                    {formatearDia(v.desde)} al {formatearDia(v.hasta)} · {dias(v.dias)} días
                  </span>
                  <Insignia tono={v.estado === 'aprobada' ? 'verde' : v.estado === 'solicitada' ? 'azul' : 'gris'}>{NOMBRE_ESTADO_VACACION[v.estado]}</Insignia>
                  {v.motivoResolucion && <span className="text-slate-500">{v.motivoResolucion}</span>}
                  <span className="ml-auto flex gap-3">
                    {v.estado === 'aprobada' && (
                      <a className="text-sky-800 hover:underline" href={`/api/portal/vacaciones/${v.id}/comprobante`} download>
                        Comprobante PDF
                      </a>
                    )}
                    {v.estado === 'solicitada' && (
                      <button className="text-red-700 hover:underline" onClick={() => void anular(v)}>
                        Retirar
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function Documentos() {
  const [lista, setLista] = useState<DocumentoTrabajador[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<DocumentoTrabajador[]>('/portal/documentos')
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-slate-900">Mis documentos</h2>
      {error && <Aviso>{error}</Aviso>}
      {!lista ? (
        !error && <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">Aún no hay documentos para ti. Aquí verás tus liquidaciones, certificados y anexos.</p>
      ) : (
        <ul className="tarjeta divide-y divide-slate-100 p-0">
          {lista.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <a className="font-medium text-sky-800 hover:underline" href={`/api/portal/documentos/${d.id}`} download>
                {d.nombre}
              </a>
              <span className="text-slate-500">
                {NOMBRE_CATEGORIA_TRABAJADOR[d.categoria as CategoriaDocumentoTrabajador] ?? d.categoria}
                {d.descripcion && ` · ${d.descripcion}`}
              </span>
              <span className="ml-auto text-slate-500">
                {formatearFecha(d.subidoEn)} · {formatearTamano(d.tamano)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Contratos() {
  const [lista, setLista] = useState<ContratoPortal[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<ContratoPortal[]>('/portal/contratos')
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  if (error) return <Aviso>{error}</Aviso>;
  if (!lista || lista.length === 0) return null;

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-slate-900">Mis contratos</h2>
      <ul className="tarjeta divide-y divide-slate-100 p-0">
        {lista.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <span className="font-medium">
              {NOMBRE_TIPO_CONTRATO[c.tipo]} · {c.cargo}
            </span>
            <Insignia tono={c.estado === 'vigente' ? 'verde' : 'gris'}>{NOMBRE_ESTADO_CONTRATO[c.estado]}</Insignia>
            <span className="text-slate-500">
              desde el {formatearDia(c.fechaInicio)}
              {c.fechaTermino && ` hasta el ${formatearDia(c.fechaTermino)}`}
            </span>
            <span className="ml-auto flex gap-3">
              {c.tieneFirmado ? (
                <a className="text-sky-800 hover:underline" href={`/api/portal/contratos/${c.id}/firmado`} download>
                  Copia firmada
                </a>
              ) : (
                <a className="text-sky-800 hover:underline" href={`/api/portal/contratos/${c.id}/pdf`} download>
                  PDF
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MiFicha({ yo }: { yo: Yo }) {
  const filas: [string, string | null][] = [
    ['Nombre', nombreCompleto(yo)],
    ['RUT', formatearRut(yo.rut)],
    ['Fecha de ingreso', formatearDia(yo.fechaIngreso)],
    ['Cargo', yo.cargo],
    ['Área', yo.area],
    ['Fecha de nacimiento', yo.fechaNacimiento && formatearDia(yo.fechaNacimiento)],
    ['Nacionalidad', yo.nacionalidad],
    ['Dirección', [yo.direccion, yo.comuna, yo.ciudad].filter(Boolean).join(', ') || null],
    ['Teléfono', yo.telefono],
    ['Email', yo.email],
    ['AFP', yo.afp && NOMBRE_AFP[yo.afp]],
    ['Salud', yo.salud === 'isapre' && yo.isapre ? `Isapre ${yo.isapre}` : NOMBRE_SALUD[yo.salud]],
    ['Cuenta para remuneraciones', [yo.banco, yo.tipoCuentaBanco && NOMBRE_TIPO_CUENTA_BANCO[yo.tipoCuentaBanco], yo.numeroCuentaBanco].filter(Boolean).join(' · ') || null],
  ];
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-slate-900">Mis datos</h2>
      <dl className="tarjeta grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {filas.map(([etiqueta, valor]) => (
          <div key={etiqueta}>
            <dt className="text-slate-500">{etiqueta}</dt>
            <dd className="text-slate-900">{valor || '—'}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-slate-500">Si algún dato está mal, avísale a Recursos humanos para que lo corrija.</p>
    </section>
  );
}
