import { useState } from 'react';
import { Campo } from './ui.tsx';
import { formatearRut, validarRut } from '../../../shared/rut.ts';

export interface DatosEmpresa {
  rut: string;
  razonSocial: string;
  giro: string;
  direccion: string;
  comuna: string;
  ciudad: string;
  email: string;
  telefono: string;
}

export const empresaVacia: DatosEmpresa = {
  rut: '',
  razonSocial: '',
  giro: '',
  direccion: '',
  comuna: '',
  ciudad: '',
  email: '',
  telefono: '',
};

/** Campos de la empresa. El RUT se valida y se formatea al salir del campo. */
export function CamposEmpresa({
  valor,
  onChange,
  errorCampo,
  deshabilitado,
}: {
  valor: DatosEmpresa;
  onChange: (v: DatosEmpresa) => void;
  errorCampo?: { campo?: string; mensaje: string } | null;
  deshabilitado?: boolean;
}) {
  const [rutTocado, setRutTocado] = useState(false);
  const cambiar = (campo: keyof DatosEmpresa) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...valor, [campo]: e.target.value });
  const errorDe = (campo: string) =>
    errorCampo?.campo?.endsWith(campo) ? errorCampo.mensaje : undefined;
  const rutInvalido = rutTocado && valor.rut !== '' && !validarRut(valor.rut);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Campo
        etiqueta="RUT"
        required
        value={valor.rut}
        placeholder="76.123.456-7"
        onChange={cambiar('rut')}
        onBlur={() => {
          setRutTocado(true);
          if (validarRut(valor.rut)) onChange({ ...valor, rut: formatearRut(valor.rut) });
        }}
        error={rutInvalido ? 'El RUT no es válido' : errorDe('rut')}
        disabled={deshabilitado}
      />
      <Campo etiqueta="Razón social" required value={valor.razonSocial} onChange={cambiar('razonSocial')} error={errorDe('razonSocial')} disabled={deshabilitado} />
      <Campo etiqueta="Giro" required value={valor.giro} onChange={cambiar('giro')} error={errorDe('giro')} disabled={deshabilitado} />
      <Campo etiqueta="Dirección" required value={valor.direccion} onChange={cambiar('direccion')} error={errorDe('direccion')} disabled={deshabilitado} />
      <Campo etiqueta="Comuna" required value={valor.comuna} onChange={cambiar('comuna')} error={errorDe('comuna')} disabled={deshabilitado} />
      <Campo etiqueta="Ciudad" required value={valor.ciudad} onChange={cambiar('ciudad')} error={errorDe('ciudad')} disabled={deshabilitado} />
      <Campo etiqueta="Email" type="email" value={valor.email} onChange={cambiar('email')} error={errorDe('email')} disabled={deshabilitado} />
      <Campo etiqueta="Teléfono" value={valor.telefono} onChange={cambiar('telefono')} error={errorDe('telefono')} disabled={deshabilitado} />
    </div>
  );
}
