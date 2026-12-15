import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { Aviso, Campo, Cargando, Casilla, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearDia, formatearFecha, formatearPesos, hoyIso } from '../../../../shared/formato.ts';
import { formatearRut, validarRut } from '../../../../shared/rut.ts';
import { ACEPTAR_ARCHIVOS, formatearTamano } from '../../../../shared/documentos.ts';
import {
  AFPS,
  CATEGORIAS_DOCUMENTO_TRABAJADOR,
  CAUSALES_TERMINO,
  causalTermino,
  diasHabilesVacaciones,
  GRATIFICACIONES,
  jornadaMaxima,
  NOMBRE_AFP,
  NOMBRE_CATEGORIA_TRABAJADOR,
  NOMBRE_ESTADO_CONTRATO,
  NOMBRE_ESTADO_VACACION,
  NOMBRE_GRATIFICACION,
  NOMBRE_SALUD,
  NOMBRE_SEXO,
  NOMBRE_TIPO_CONTRATO,
  NOMBRE_TIPO_CUENTA_BANCO,
  nombreCompleto,
  SEXOS,
  SISTEMAS_SALUD,
  TIPOS_CONTRATO,
  TIPOS_CUENTA_BANCO,
  type CategoriaDocumentoTrabajador,
  type Gratificacion,
  type TipoContrato,
} from '../../../../shared/rrhh.ts';
import type { Contrato, DocumentoTrabajador, Ficha, Saldo, Vacacion } from './tipos.ts';

const PESTANAS = [
  ['datos', 'Datos'],
  ['contratos', 'Contratos'],
  ['documentos', 'Documentos'],
  ['vacaciones', 'Vacaciones'],
] as const;
type Pestana = (typeof PESTANAS)[number][0];

const dias = (n: number) => String(n).replace('.', ',');

/** Ficha de un trabajador, al estilo de una carpeta: datos, contratos, documentos y vacaciones. */
export function FichaTrabajador() {
  const { id } = useParams();
  const esNuevo = id === 'nuevo';
  const [params, setParams] = useSearchParams();
  const pestana = (PESTANAS.find(([p]) => p === params.get('pestana'))?.[0] ?? 'datos') as Pestana;
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    if (esNuevo) return;
    api
      .get<Ficha>(`/rrhh/trabajadores/${id}`)
      .then(setFicha)
      .catch((err) => setError(mensajeDeError(err)));
  }, [id, esNuevo]);
  useEffect(cargar, [cargar]);

  if (esNuevo) {
    return (
      <div className="max-w-4xl space-y-6">
        <Volver />
        <Titulo>Nuevo trabajador</Titulo>
        <FormularioFicha />
      </div>
    );
  }
  if (error) return <Aviso>{error}</Aviso>;
  if (!ficha) return <Cargando />;

  return (
    <div className="max-w-5xl space-y-6">
      <Volver />
      <div className="flex flex-wrap items-start gap-3">
        <Titulo
          descripcion={
            <>
              {formatearRut(ficha.rut)} · {ficha.cargo ?? 'Sin cargo'} · ingreso el {formatearDia(ficha.fechaIngreso)}
            </>
          }
        >
          {nombreCompleto(ficha)}{' '}
          {ficha.estado === 'desvinculado' && <Insignia>Desvinculado el {formatearDia(ficha.fechaTermino!)}</Insignia>}
        </Titulo>
        <div className="ml-auto">
          <Desvinculacion ficha={ficha} alCambiar={cargar} />
        </div>
      </div>

      <nav className="flex gap-1 border-b border-slate-200">
        {PESTANAS.map(([p, texto]) => (
          <button
            key={p}
            onClick={() => setParams({ pestana: p }, { replace: true })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${pestana === p ? 'border-sky-700 font-medium text-sky-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
          >
            {texto}
          </button>
        ))}
      </nav>

      {pestana === 'datos' && (
        <>
          <FormularioFicha ficha={ficha} alGuardar={cargar} />
          <AccesoPortal ficha={ficha} alCambiar={cargar} />
        </>
      )}
      {pestana === 'contratos' && <Contratos ficha={ficha} />}
      {pestana === 'documentos' && <Documentos ficha={ficha} />}
      {pestana === 'vacaciones' && <Vacaciones ficha={ficha} alCambiar={cargar} />}
    </div>
  );
}

function Volver() {
  return (
    <Link to="/rrhh" className="text-sm text-sky-800 hover:underline">
      ← Trabajadores
    </Link>
  );
}

// ─── Datos ───────────────────────────────────────────────────────────────────

const CAMPOS_TEXTO = [
  'apellidoMaterno', 'fechaNacimiento', 'estadoCivil', 'direccion', 'comuna', 'ciudad', 'telefono', 'email', 'cargo', 'area',
  'isapre', 'banco', 'numeroCuentaBanco', 'contactoEmergencia', 'telefonoEmergencia',
] as const;

type FormFicha = Record<(typeof CAMPOS_TEXTO)[number] | 'rut' | 'nombres' | 'apellidoPaterno' | 'nacionalidad' | 'fechaIngreso' | 'afp' | 'sexo' | 'tipoCuentaBanco', string> & {
  salud: string;
  cargasFamiliares: string;
  planIsapreUf: string;
};

function aFormulario(f?: Ficha): FormFicha {
  const base = Object.fromEntries(CAMPOS_TEXTO.map((c) => [c, f?.[c] ?? ''])) as Record<(typeof CAMPOS_TEXTO)[number], string>;
  return {
    ...base,
    rut: f ? formatearRut(f.rut) : '',
    nombres: f?.nombres ?? '',
    apellidoPaterno: f?.apellidoPaterno ?? '',
    nacionalidad: f?.nacionalidad ?? 'Chilena',
    fechaIngreso: f?.fechaIngreso ?? hoyIso(),
    afp: f?.afp ?? '',
    sexo: f?.sexo ?? '',
    tipoCuentaBanco: f?.tipoCuentaBanco ?? '',
    salud: f?.salud ?? 'fonasa',
    cargasFamiliares: String(f?.cargasFamiliares ?? 0),
    planIsapreUf: f?.planIsapreUf ? String(f.planIsapreUf).replace('.', ',') : '',
  };
}

function Selector({
  etiqueta,
  valor,
  cambiar,
  opciones,
  vacio,
}: {
  etiqueta: string;
  valor: string;
  cambiar: (v: string) => void;
  opciones: [string, string][];
  vacio?: string;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-slate-700">{etiqueta}</span>
      <select className="campo" value={valor} onChange={(e) => cambiar(e.target.value)}>
        {vacio !== undefined && <option value="">{vacio}</option>}
        {opciones.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}

function FormularioFicha({ ficha, alGuardar }: { ficha?: Ficha; alGuardar?: () => void }) {
  const navegar = useNavigate();
  const [form, setForm] = useState<FormFicha>(() => aFormulario(ficha));
  const [errorCampo, setErrorCampo] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [listo, setListo] = useState(false);
  const cambiar = (cambio: Partial<FormFicha>) => {
    setListo(false);
    setForm({ ...form, ...cambio });
  };
  const errorDe = (campo: string) => (errorCampo?.campo === campo ? errorCampo.mensaje : undefined);
  const texto = (campo: keyof FormFicha, etiqueta: string, extra: Partial<Parameters<typeof Campo>[0]> = {}) => (
    <Campo etiqueta={etiqueta} value={form[campo]} error={errorDe(campo)} onChange={(e) => cambiar({ [campo]: e.target.value })} {...extra} />
  );

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    setErrorCampo(null);
    const datos = {
      ...form,
      afp: form.afp || null,
      sexo: form.sexo || null,
      tipoCuentaBanco: form.tipoCuentaBanco || null,
      fechaNacimiento: form.fechaNacimiento || null,
      cargasFamiliares: Number(form.cargasFamiliares) || 0,
      planIsapreUf: form.salud === 'isapre' && form.planIsapreUf ? Number(form.planIsapreUf.replace(',', '.')) : null,
    };
    try {
      if (ficha) {
        await api.put(`/rrhh/trabajadores/${ficha.id}`, datos);
        setListo(true);
        alGuardar?.();
      } else {
        const r = await api.post<{ id: number }>('/rrhh/trabajadores', datos);
        navegar(`/rrhh/${r.id}?pestana=contratos`, { replace: true });
      }
    } catch (err) {
      setErrorCampo({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setGuardando(false);
    }
  }

  // Los errores de los campos de texto se ven junto al campo; el resto, abajo.
  const mostrados: string[] = [...CAMPOS_TEXTO, 'rut', 'nombres', 'apellidoPaterno', 'nacionalidad', 'fechaIngreso', 'cargasFamiliares', 'planIsapreUf'];
  return (
    <form onSubmit={guardar} className="tarjeta space-y-5">
      <h2 className="font-medium text-slate-900">Datos personales</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo
          etiqueta="RUT"
          required
          value={form.rut}
          placeholder="12.345.678-5"
          error={errorDe('rut') ?? (form.rut && !validarRut(form.rut) ? 'El RUT no es válido' : undefined)}
          onChange={(e) => cambiar({ rut: e.target.value })}
          onBlur={() => validarRut(form.rut) && cambiar({ rut: formatearRut(form.rut) })}
        />
        {texto('nombres', 'Nombres', { required: true, maxLength: 120 })}
        {texto('apellidoPaterno', 'Apellido paterno', { required: true, maxLength: 80 })}
        {texto('apellidoMaterno', 'Apellido materno', { maxLength: 80 })}
        {texto('fechaNacimiento', 'Fecha de nacimiento', { type: 'date' })}
        <Selector etiqueta="Sexo" valor={form.sexo} cambiar={(v) => cambiar({ sexo: v })} vacio="—" opciones={SEXOS.map((s) => [s, NOMBRE_SEXO[s]])} />
        {texto('nacionalidad', 'Nacionalidad', { maxLength: 60 })}
        {texto('estadoCivil', 'Estado civil', { maxLength: 30 })}
        {texto('telefono', 'Teléfono', { maxLength: 30 })}
        {texto('email', 'Email', { type: 'email', maxLength: 200 })}
        {texto('direccion', 'Dirección', { maxLength: 200 })}
        {texto('comuna', 'Comuna', { maxLength: 100 })}
        {texto('ciudad', 'Ciudad', { maxLength: 100 })}
        {texto('contactoEmergencia', 'Contacto de emergencia', { maxLength: 120 })}
        {texto('telefonoEmergencia', 'Teléfono de emergencia', { maxLength: 30 })}
      </div>

      <h2 className="font-medium text-slate-900">Trabajo y previsión</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        {texto('fechaIngreso', 'Fecha de ingreso', { type: 'date', required: true })}
        {texto('cargo', 'Cargo', { maxLength: 120 })}
        {texto('area', 'Área', { maxLength: 120 })}
        <Selector etiqueta="AFP" valor={form.afp} cambiar={(v) => cambiar({ afp: v })} vacio="Sin AFP informada" opciones={AFPS.map((a) => [a, NOMBRE_AFP[a]])} />
        <Selector etiqueta="Salud" valor={form.salud} cambiar={(v) => cambiar({ salud: v })} opciones={SISTEMAS_SALUD.map((s) => [s, NOMBRE_SALUD[s]])} />
        {form.salud === 'isapre' && texto('isapre', 'Isapre', { required: true, maxLength: 80 })}
        {form.salud === 'isapre' && texto('planIsapreUf', 'Plan pactado (UF)', { inputMode: 'decimal', ayuda: 'Lo que pase del 7 % se descuenta como adicional' })}
        {texto('cargasFamiliares', 'Cargas familiares', { type: 'number', min: 0, max: 20 })}
      </div>

      <h2 className="font-medium text-slate-900">Pago de remuneraciones</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        {texto('banco', 'Banco', { maxLength: 80 })}
        <Selector
          etiqueta="Tipo de cuenta"
          valor={form.tipoCuentaBanco}
          cambiar={(v) => cambiar({ tipoCuentaBanco: v })}
          vacio="—"
          opciones={TIPOS_CUENTA_BANCO.map((t) => [t, NOMBRE_TIPO_CUENTA_BANCO[t]])}
        />
        {texto('numeroCuentaBanco', 'N° de cuenta', { maxLength: 30 })}
      </div>

      {errorCampo && !mostrados.includes(errorCampo.campo ?? '') && <Aviso>{errorCampo.mensaje}</Aviso>}
      {listo && <Aviso tipo="exito">Ficha guardada.</Aviso>}
      <button className="boton" disabled={guardando}>
        {guardando ? 'Guardando…' : ficha ? 'Guardar cambios' : 'Crear ficha'}
      </button>
    </form>
  );
}

function Desvinculacion({ ficha, alCambiar }: { ficha: Ficha; alCambiar: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [fecha, setFecha] = useState(hoyIso());
  const [causal, setCausal] = useState('');
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function desvincular(e: FormEvent) {
    e.preventDefault();
    try {
      await api.post(`/rrhh/trabajadores/${ficha.id}/desvincular`, {
        fechaTermino: fecha,
        causalTermino: causal ? Number(causal) : null,
        motivoTermino: motivo,
      });
      setAbierto(false);
      alCambiar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function reincorporar() {
    if (!window.confirm('¿Reincorporar al trabajador? Se borra la fecha de término.')) return;
    try {
      await api.post(`/rrhh/trabajadores/${ficha.id}/reincorporar`);
      alCambiar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  if (ficha.estado === 'desvinculado') {
    return (
      <div className="space-y-2 text-right text-sm">
        <p className="text-slate-600">{ficha.motivoTermino}</p>
        <div className="flex justify-end gap-2">
          <Link className="boton" to={`/rrhh/${ficha.id}/finiquito`}>
            Finiquito
          </Link>
          <button className="boton-secundario" onClick={() => void reincorporar()}>
            Reincorporar
          </button>
        </div>
        {error && <p className="text-red-600">{error}</p>}
      </div>
    );
  }
  if (!abierto) {
    return (
      <button className="boton-secundario" onClick={() => setAbierto(true)}>
        Desvincular
      </button>
    );
  }
  return (
    <form onSubmit={desvincular} className="tarjeta w-80 space-y-3">
      <Campo etiqueta="Último día de trabajo" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
      <Selector
        etiqueta="Causal de término"
        valor={causal}
        vacio="Elige la causal"
        opciones={CAUSALES_TERMINO.map((c) => [String(c.codigo), `${c.articulo}: ${c.nombre}`])}
        cambiar={(v) => {
          setCausal(v);
          const c = causalTermino(Number(v));
          if (c && (!motivo || CAUSALES_TERMINO.some((x) => motivo === `${x.nombre} (${x.articulo})`))) setMotivo(`${c.nombre} (${c.articulo})`);
        }}
      />
      <Campo
        etiqueta="Detalle del motivo"
        required
        maxLength={200}
        value={motivo}
        placeholder="Ej.: Renuncia voluntaria (art. 159 N° 2)"
        onChange={(e) => setMotivo(e.target.value)}
      />
      <p className="text-xs text-slate-500">Termina sus contratos vigentes y suspende su acceso al portal. Después puedes preparar el finiquito en Remuneraciones.</p>
      {error && <Aviso>{error}</Aviso>}
      <div className="flex gap-2">
        <button className="boton">Desvincular</button>
        <button type="button" className="boton-secundario" onClick={() => setAbierto(false)}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function AccesoPortal({ ficha, alCambiar }: { ficha: Ficha; alCambiar: () => void }) {
  const [email, setEmail] = useState(ficha.email ?? '');
  const [clave, setClave] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function dar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api.post<{ passwordTemporal: string | null }>(`/rrhh/trabajadores/${ficha.id}/acceso`, { email });
      setClave(r.passwordTemporal);
      alCambiar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function quitar() {
    if (!window.confirm('¿Quitar el acceso al portal? Dejará de ver sus documentos y vacaciones.')) return;
    try {
      await api.delete(`/rrhh/trabajadores/${ficha.id}/acceso`);
      setClave(null);
      alCambiar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <div className="tarjeta space-y-3">
      <h2 className="font-medium text-slate-900">Portal del trabajador</h2>
      <p className="text-sm text-slate-600">
        Con acceso, el trabajador entra con su email y ve su ficha, sus contratos y los documentos que marques como visibles, y pide vacaciones.
      </p>
      {ficha.acceso ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            Entra como <strong>{ficha.acceso.email}</strong>
          </span>
          {ficha.acceso.activo === false && <Insignia>Suspendido</Insignia>}
          <button className="boton-secundario ml-auto" onClick={() => void quitar()}>
            Quitar acceso
          </button>
        </div>
      ) : (
        <form onSubmit={dar} className="flex flex-wrap items-end gap-2">
          <div className="w-72">
            <Campo etiqueta="Email para entrar" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <button className="boton" disabled={ficha.estado !== 'activo'}>
            Dar acceso
          </button>
        </form>
      )}
      {clave && (
        <Aviso tipo="exito">
          Contraseña temporal: <code className="font-mono font-semibold">{clave}</code>. Entrégasela al trabajador; se muestra solo esta vez y
          deberá cambiarla al entrar.
        </Aviso>
      )}
      {ficha.acceso && !clave && (
        <p className="text-xs text-slate-500">Si el email ya tenía cuenta en el sistema, entra con su contraseña de siempre.</p>
      )}
      {error && <Aviso>{error}</Aviso>}
    </div>
  );
}

// ─── Contratos ───────────────────────────────────────────────────────────────

interface FormContrato {
  id?: number;
  tipo: TipoContrato;
  fechaInicio: string;
  fechaTermino: string;
  cargo: string;
  funciones: string;
  lugarTrabajo: string;
  jornadaHoras: string;
  distribucionJornada: string;
  sueldoBase: string;
  gratificacion: Gratificacion;
  colacion: string;
  movilizacion: string;
  otrasClausulas: string;
}

function Contratos({ ficha }: { ficha: Ficha }) {
  const [lista, setLista] = useState<Contrato[] | null>(null);
  const [editando, setEditando] = useState<FormContrato | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const entrada = useRef<HTMLInputElement>(null);
  const [subiendoA, setSubiendoA] = useState<number | null>(null);

  const cargar = useCallback(() => {
    api
      .get<Contrato[]>(`/rrhh/trabajadores/${ficha.id}/contratos`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [ficha.id]);
  useEffect(cargar, [cargar]);

  function nuevo() {
    const inicio = lista && lista.length > 0 ? hoyIso() : ficha.fechaIngreso;
    setErrorForm(null);
    setEditando({
      tipo: 'indefinido',
      fechaInicio: inicio,
      fechaTermino: '',
      cargo: ficha.cargo ?? '',
      funciones: '',
      lugarTrabajo: '',
      jornadaHoras: String(jornadaMaxima(inicio)),
      distribucionJornada: 'Lunes a viernes, de 9:00 a 18:00, con una hora de colación',
      sueldoBase: '',
      gratificacion: 'art50',
      colacion: '0',
      movilizacion: '0',
      otrasClausulas: '',
    });
  }

  function editar(c: Contrato) {
    setErrorForm(null);
    setEditando({
      ...c,
      fechaTermino: c.fechaTermino ?? '',
      jornadaHoras: String(c.jornadaHoras),
      sueldoBase: String(c.sueldoBase),
      colacion: String(c.colacion),
      movilizacion: String(c.movilizacion),
      otrasClausulas: c.otrasClausulas ?? '',
    });
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setErrorForm(null);
    const { id, ...resto } = editando;
    const datos = {
      ...resto,
      fechaTermino: resto.tipo === 'indefinido' ? null : resto.fechaTermino || null,
      jornadaHoras: Number(resto.jornadaHoras.replace(',', '.')),
      sueldoBase: Math.trunc(Number(resto.sueldoBase) || 0),
      colacion: Math.trunc(Number(resto.colacion) || 0),
      movilizacion: Math.trunc(Number(resto.movilizacion) || 0),
      otrasClausulas: resto.otrasClausulas || null,
    };
    try {
      const r = id
        ? await api.put<{ avisos: string[] }>(`/rrhh/contratos/${id}`, datos)
        : await api.post<{ avisos: string[] }>(`/rrhh/trabajadores/${ficha.id}/contratos`, datos);
      setAvisos(r.avisos);
      setEditando(null);
      cargar();
    } catch (err) {
      setErrorForm(mensajeDeError(err));
    }
  }

  async function accion(c: Contrato, que: 'vigente' | 'terminar' | 'eliminar') {
    const preguntas = {
      vigente: 'Marca el contrato como firmado y vigente. Ya no se podrá editar; los cambios se hacen con anexos. ¿Seguir?',
      terminar: '¿Dar por terminado este contrato?',
      eliminar: '¿Eliminar este borrador?',
    };
    if (!window.confirm(preguntas[que])) return;
    try {
      if (que === 'eliminar') await api.delete(`/rrhh/contratos/${c.id}`);
      else await api.post(`/rrhh/contratos/${c.id}/${que}`);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function subirFirmado(archivo: File) {
    if (!subiendoA) return;
    const datos = new FormData();
    datos.append('archivo', archivo);
    try {
      await api.post(`/rrhh/contratos/${subiendoA}/firmado`, datos);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setSubiendoA(null);
      if (entrada.current) entrada.current.value = '';
    }
  }

  const cambiar = (cambio: Partial<FormContrato>) => editando && setEditando({ ...editando, ...cambio });
  const maxima = editando && editando.fechaInicio ? jornadaMaxima(editando.fechaInicio) : null;

  return (
    <div className="space-y-4">
      {error && <Aviso>{error}</Aviso>}
      {avisos.map((a) => (
        <Aviso key={a} tipo="info">
          {a}
        </Aviso>
      ))}
      <div className="flex items-center gap-2">
        <p className="text-sm text-slate-600">
          El PDF es un modelo con las cláusulas del art. 10 del Código del Trabajo: revísalo antes de firmarlo y sube la versión firmada.
        </p>
        {!editando && ficha.estado === 'activo' && (
          <button className="boton ml-auto shrink-0" onClick={nuevo}>
            Nuevo contrato
          </button>
        )}
      </div>

      {editando && (
        <form onSubmit={guardar} className="tarjeta space-y-4">
          <h2 className="font-medium text-slate-900">{editando.id ? 'Editar borrador' : 'Nuevo contrato'}</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <Selector
              etiqueta="Tipo"
              valor={editando.tipo}
              cambiar={(v) => cambiar({ tipo: v as TipoContrato })}
              opciones={TIPOS_CONTRATO.map((t) => [t, NOMBRE_TIPO_CONTRATO[t]])}
            />
            <Campo etiqueta="Inicio" type="date" required value={editando.fechaInicio} onChange={(e) => cambiar({ fechaInicio: e.target.value })} />
            {editando.tipo !== 'indefinido' && (
              <Campo etiqueta="Término" type="date" required value={editando.fechaTermino} onChange={(e) => cambiar({ fechaTermino: e.target.value })} />
            )}
            <Campo etiqueta="Cargo" required maxLength={120} value={editando.cargo} onChange={(e) => cambiar({ cargo: e.target.value })} />
            <div className="sm:col-span-2">
              <Campo
                etiqueta="Lugar de trabajo"
                required
                maxLength={200}
                value={editando.lugarTrabajo}
                placeholder="Dirección donde trabajará"
                onChange={(e) => cambiar({ lugarTrabajo: e.target.value })}
              />
            </div>
          </div>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">
              Funciones<span className="text-red-600"> *</span>
            </span>
            <textarea className="campo min-h-20" required maxLength={2000} value={editando.funciones} onChange={(e) => cambiar({ funciones: e.target.value })} />
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <Campo
              etiqueta="Horas semanales"
              required
              inputMode="decimal"
              value={editando.jornadaHoras}
              ayuda={maxima ? `Máximo legal a esa fecha: ${maxima} horas` : undefined}
              onChange={(e) => cambiar({ jornadaHoras: e.target.value })}
            />
            <div className="sm:col-span-2">
              <Campo
                etiqueta="Distribución de la jornada"
                required
                maxLength={300}
                value={editando.distribucionJornada}
                onChange={(e) => cambiar({ distribucionJornada: e.target.value })}
              />
            </div>
            <Campo etiqueta="Sueldo base mensual ($)" required type="number" min={1} value={editando.sueldoBase} onChange={(e) => cambiar({ sueldoBase: e.target.value })} />
            <Campo etiqueta="Colación ($)" type="number" min={0} value={editando.colacion} onChange={(e) => cambiar({ colacion: e.target.value })} />
            <Campo etiqueta="Movilización ($)" type="number" min={0} value={editando.movilizacion} onChange={(e) => cambiar({ movilizacion: e.target.value })} />
          </div>
          <Selector
            etiqueta="Gratificación"
            valor={editando.gratificacion}
            cambiar={(v) => cambiar({ gratificacion: v as Gratificacion })}
            opciones={GRATIFICACIONES.map((g) => [g, NOMBRE_GRATIFICACION[g]])}
          />
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Otros pactos (opcional)</span>
            <textarea className="campo min-h-16" maxLength={4000} value={editando.otrasClausulas} onChange={(e) => cambiar({ otrasClausulas: e.target.value })} />
          </label>
          {errorForm && <Aviso>{errorForm}</Aviso>}
          <div className="flex gap-2">
            <button className="boton">Guardar borrador</button>
            <button type="button" className="boton-secundario" onClick={() => setEditando(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      <input
        ref={entrada}
        type="file"
        className="hidden"
        accept={ACEPTAR_ARCHIVOS}
        onChange={(e) => e.target.files?.[0] && void subirFirmado(e.target.files[0])}
      />

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">Aún no tiene contratos.</p>
      ) : (
        <ul className="space-y-3">
          {lista.map((c) => (
            <li key={c.id} className="tarjeta space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {NOMBRE_TIPO_CONTRATO[c.tipo]} · {c.cargo}
                </span>
                <Insignia tono={c.estado === 'vigente' ? 'verde' : c.estado === 'borrador' ? 'azul' : 'gris'}>{NOMBRE_ESTADO_CONTRATO[c.estado]}</Insignia>
                <span className="text-sm text-slate-600">
                  desde el {formatearDia(c.fechaInicio)}
                  {c.fechaTermino && ` hasta el ${formatearDia(c.fechaTermino)}`} · {formatearPesos(c.sueldoBase)} · {dias(c.jornadaHoras)} h
                </span>
              </div>
              {c.avisos.map((a) => (
                <p key={a} className="text-xs text-amber-700">
                  {a}
                </p>
              ))}
              <div className="flex flex-wrap gap-2 text-sm">
                <a className="boton-secundario" href={`/api/rrhh/contratos/${c.id}/pdf`} download>
                  Descargar PDF
                </a>
                {c.documentoFirmadoId ? (
                  <a className="boton-secundario" href={`/api/rrhh/contratos/${c.id}/firmado`} download>
                    Ver firmado
                  </a>
                ) : null}
                <button
                  className="boton-secundario"
                  onClick={() => {
                    setSubiendoA(c.id);
                    entrada.current?.click();
                  }}
                >
                  {c.documentoFirmadoId ? 'Reemplazar firmado' : 'Subir firmado'}
                </button>
                {c.estado === 'borrador' && (
                  <>
                    <button className="boton-secundario" onClick={() => editar(c)}>
                      Editar
                    </button>
                    <button className="boton" onClick={() => void accion(c, 'vigente')}>
                      Marcar vigente
                    </button>
                    <button className="boton-secundario text-red-700" onClick={() => void accion(c, 'eliminar')}>
                      Eliminar
                    </button>
                  </>
                )}
                {c.estado === 'vigente' && (
                  <button className="boton-secundario" onClick={() => void accion(c, 'terminar')}>
                    Terminar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── Documentos ──────────────────────────────────────────────────────────────

function Documentos({ ficha }: { ficha: Ficha }) {
  const [lista, setLista] = useState<DocumentoTrabajador[] | null>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [categoria, setCategoria] = useState<CategoriaDocumentoTrabajador>('liquidacion');
  const [descripcion, setDescripcion] = useState('');
  const [visible, setVisible] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);

  const cargar = useCallback(() => {
    api
      .get<DocumentoTrabajador[]>(`/rrhh/trabajadores/${ficha.id}/documentos`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [ficha.id]);
  useEffect(cargar, [cargar]);

  async function subir(e: FormEvent) {
    e.preventDefault();
    if (!archivo) return;
    setSubiendo(true);
    setError(null);
    const datos = new FormData();
    datos.append('archivo', archivo);
    datos.append('categoria', categoria);
    datos.append('descripcion', descripcion);
    datos.append('visibleTrabajador', visible ? 'true' : 'false');
    try {
      await api.post(`/rrhh/trabajadores/${ficha.id}/documentos`, datos);
      setArchivo(null);
      setDescripcion('');
      if (entrada.current) entrada.current.value = '';
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setSubiendo(false);
    }
  }

  async function eliminar(d: DocumentoTrabajador) {
    if (!window.confirm(`¿Eliminar "${d.nombre}"? No se puede deshacer.`)) return;
    try {
      await api.delete(`/rrhh/trabajadores/${ficha.id}/documentos/${d.id}`);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={subir} className="tarjeta grid gap-4 sm:grid-cols-2 sm:items-end">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Archivo</span>
          <input
            ref={entrada}
            type="file"
            required
            accept={ACEPTAR_ARCHIVOS}
            onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm"
          />
        </label>
        <Selector
          etiqueta="Tipo de documento"
          valor={categoria}
          cambiar={(v) => setCategoria(v as CategoriaDocumentoTrabajador)}
          opciones={CATEGORIAS_DOCUMENTO_TRABAJADOR.map((c) => [c, NOMBRE_CATEGORIA_TRABAJADOR[c]])}
        />
        <Campo etiqueta="Descripción" maxLength={500} value={descripcion} placeholder="Ej.: Liquidación de noviembre 2026" onChange={(e) => setDescripcion(e.target.value)} />
        <div className="flex flex-wrap items-center gap-4">
          <Casilla etiqueta="El trabajador lo ve en su portal" marcada={visible} cambiar={setVisible} />
          <button className="boton ml-auto" disabled={!archivo || subiendo}>
            {subiendo ? 'Subiendo…' : 'Subir'}
          </button>
        </div>
      </form>
      {error && <Aviso>{error}</Aviso>}
      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">Aún no tiene documentos.</p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Documento</th>
                <th className="px-4 py-2 font-medium">Tipo</th>
                <th className="px-4 py-2 font-medium">Subido</th>
                <th className="px-4 py-2 font-medium">Tamaño</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {lista.map((d) => (
                <tr key={d.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">
                    <a className="text-sky-800 hover:underline" href={`/api/rrhh/trabajadores/${ficha.id}/documentos/${d.id}`} download>
                      {d.nombre}
                    </a>
                    {d.descripcion && <p className="text-xs text-slate-500">{d.descripcion}</p>}
                  </td>
                  <td className="px-4 py-2">
                    {NOMBRE_CATEGORIA_TRABAJADOR[d.categoria as CategoriaDocumentoTrabajador] ?? d.categoria}{' '}
                    {!d.visibleTrabajador && <Insignia>Solo RR.HH.</Insignia>}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-600">
                    {formatearFecha(d.subidoEn)}
                    {d.subidoPor && <span className="block text-xs">{d.subidoPor}</span>}
                  </td>
                  <td className="px-4 py-2 text-slate-600">{formatearTamano(d.tamano)}</td>
                  <td className="px-4 py-2 text-right">
                    <button className="text-sm text-red-700 hover:underline" onClick={() => void eliminar(d)}>
                      Eliminar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Vacaciones ──────────────────────────────────────────────────────────────

export function TarjetasSaldo({ saldo }: { saldo: Saldo }) {
  const disponibles = saldo.saldo - saldo.pendientes;
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      {[
        ['Saldo disponible', disponibles, 'días hábiles'],
        ['Devengados', saldo.devengados + saldo.ajuste, saldo.ajuste ? `incluye ajuste de ${dias(saldo.ajuste)}` : '1,25 por mes trabajado'],
        ['Tomados', saldo.tomados, 'aprobados'],
        ['Por aprobar', saldo.pendientes, 'pedidos'],
      ].map(([titulo, valor, nota]) => (
        <div key={titulo as string} className="tarjeta">
          <p className="text-xs text-slate-500">{titulo}</p>
          <p className={`text-2xl font-semibold ${typeof valor === 'number' && valor < 0 ? 'text-red-700' : 'text-slate-900'}`}>{dias(valor as number)}</p>
          <p className="text-xs text-slate-500">{nota}</p>
        </div>
      ))}
    </div>
  );
}

function Vacaciones({ ficha, alCambiar }: { ficha: Ficha; alCambiar: () => void }) {
  const [datos, setDatos] = useState<{ saldo: Saldo; lista: Vacacion[] } | null>(null);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [comentario, setComentario] = useState('');
  const [aprobar, setAprobar] = useState(true);
  const [ajuste, setAjuste] = useState(String(ficha.vacacionesAjuste).replace('.', ','));
  const [notaAjuste, setNotaAjuste] = useState(ficha.vacacionesAjusteNota ?? '');
  const [avisos, setAvisos] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .get<{ saldo: Saldo; lista: Vacacion[] }>(`/rrhh/trabajadores/${ficha.id}/vacaciones`)
      .then(setDatos)
      .catch((err) => setError(mensajeDeError(err)));
  }, [ficha.id]);
  useEffect(cargar, [cargar]);

  const habiles = desde && hasta && hasta >= desde ? diasHabilesVacaciones(desde, hasta) : 0;

  async function registrar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api.post<{ avisos: string[] }>(`/rrhh/trabajadores/${ficha.id}/vacaciones`, { desde, hasta, comentario, aprobar });
      setAvisos(r.avisos);
      setDesde('');
      setHasta('');
      setComentario('');
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function accion(v: Vacacion, que: 'aprobar' | 'rechazar' | 'anular') {
    setError(null);
    try {
      if (que === 'anular') {
        if (!window.confirm('¿Anular estas vacaciones? Los días vuelven al saldo.')) return;
        await api.post(`/rrhh/vacaciones/${v.id}/anular`);
      } else {
        const motivo = que === 'rechazar' ? window.prompt('¿Por qué se rechaza? El trabajador verá este motivo.') : null;
        if (que === 'rechazar' && !motivo) return;
        await api.post(`/rrhh/vacaciones/${v.id}/resolver`, { aprobar: que === 'aprobar', motivo });
      }
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function guardarAjuste(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.put(`/rrhh/trabajadores/${ficha.id}/vacaciones-ajuste`, { dias: Number(ajuste.replace(',', '.')) || 0, nota: notaAjuste });
      cargar();
      alCambiar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  if (!datos) return error ? <Aviso>{error}</Aviso> : <Cargando />;
  return (
    <div className="space-y-5">
      <TarjetasSaldo saldo={datos.saldo} />
      <p className="text-xs text-slate-500">
        Calculado al {formatearDia(datos.saldo.al)}. No incluye el feriado progresivo (1 día más cada 3 años sobre 10 trabajados): agrégalo en el ajuste
        cuando el trabajador acredite sus años.
      </p>
      {error && <Aviso>{error}</Aviso>}
      {avisos.map((a) => (
        <Aviso key={a} tipo="info">
          {a}
        </Aviso>
      ))}

      {ficha.estado === 'activo' && (
        <form onSubmit={registrar} className="tarjeta grid gap-4 sm:grid-cols-4 sm:items-end">
          <Campo etiqueta="Desde" type="date" required value={desde} onChange={(e) => setDesde(e.target.value)} />
          <Campo etiqueta="Hasta" type="date" required value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} ayuda={habiles ? `${habiles} días hábiles` : undefined} />
          <Campo etiqueta="Comentario" maxLength={500} value={comentario} onChange={(e) => setComentario(e.target.value)} />
          <div className="space-y-2">
            <Casilla etiqueta="Dejar aprobadas" marcada={aprobar} cambiar={setAprobar} />
            <button className="boton w-full" disabled={!habiles}>
              Registrar vacaciones
            </button>
          </div>
        </form>
      )}

      {datos.lista.length === 0 ? (
        <p className="text-sm text-slate-500">No hay vacaciones registradas.</p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Período</th>
                <th className="px-4 py-2 font-medium">Días</th>
                <th className="px-4 py-2 font-medium">Estado</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {datos.lista.map((v) => (
                <tr key={v.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">
                    {formatearDia(v.desde)} al {formatearDia(v.hasta)}
                    {v.comentario && <p className="text-xs text-slate-500">{v.comentario}</p>}
                  </td>
                  <td className="px-4 py-2">{dias(v.dias)}</td>
                  <td className="px-4 py-2">
                    <Insignia tono={v.estado === 'aprobada' ? 'verde' : v.estado === 'solicitada' ? 'azul' : 'gris'}>{NOMBRE_ESTADO_VACACION[v.estado]}</Insignia>
                    {v.motivoResolucion && <p className="text-xs text-slate-500">{v.motivoResolucion}</p>}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    <span className="inline-flex gap-3">
                      {v.estado === 'solicitada' && (
                        <>
                          <button className="text-sky-800 hover:underline" onClick={() => void accion(v, 'aprobar')}>
                            Aprobar
                          </button>
                          <button className="text-sky-800 hover:underline" onClick={() => void accion(v, 'rechazar')}>
                            Rechazar
                          </button>
                        </>
                      )}
                      {v.estado === 'aprobada' && (
                        <a className="text-sky-800 hover:underline" href={`/api/rrhh/vacaciones/${v.id}/comprobante`} download>
                          Comprobante PDF
                        </a>
                      )}
                      {(v.estado === 'solicitada' || v.estado === 'aprobada') && (
                        <button className="text-red-700 hover:underline" onClick={() => void accion(v, 'anular')}>
                          Anular
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form onSubmit={guardarAjuste} className="tarjeta grid gap-4 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <Campo
          etiqueta="Ajuste de días"
          inputMode="decimal"
          value={ajuste}
          ayuda="Positivo suma, negativo resta"
          onChange={(e) => setAjuste(e.target.value)}
        />
        <Campo
          etiqueta="Motivo del ajuste"
          maxLength={200}
          value={notaAjuste}
          placeholder="Ej.: Saldo pendiente al empezar a usar el sistema"
          onChange={(e) => setNotaAjuste(e.target.value)}
        />
        <button className="boton-secundario">Guardar ajuste</button>
      </form>
    </div>
  );
}
