import type { InputHTMLAttributes, ReactNode } from 'react';

export function Campo({
  etiqueta,
  error,
  ayuda,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { etiqueta: string; error?: string; ayuda?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-slate-700">
        {etiqueta}
        {props.required && <span className="text-red-600"> *</span>}
      </span>
      <input {...props} className="campo" aria-invalid={error ? true : undefined} />
      {error ? (
        <span className="text-xs text-red-600">{error}</span>
      ) : ayuda ? (
        <span className="text-xs text-slate-500">{ayuda}</span>
      ) : null}
    </label>
  );
}

export function Aviso({ tipo = 'error', children }: { tipo?: 'error' | 'exito' | 'info'; children: ReactNode }) {
  const estilos = {
    error: 'border-red-200 bg-red-50 text-red-800',
    exito: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
  }[tipo];
  return (
    <div role={tipo === 'error' ? 'alert' : 'status'} className={`rounded-md border px-4 py-3 text-sm ${estilos}`}>
      {children}
    </div>
  );
}

export function Titulo({ children, descripcion }: { children: ReactNode; descripcion?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-semibold text-slate-900">{children}</h1>
      {descripcion && <p className="mt-1 text-sm text-slate-600">{descripcion}</p>}
    </div>
  );
}

export function PantallaCentrada({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center p-4">{children}</div>;
}

export function Cargando() {
  return <p className="p-6 text-sm text-slate-500">Cargando…</p>;
}

/** Casilla con texto, para formularios. */
export function Casilla({
  etiqueta,
  marcada,
  cambiar,
  disabled,
}: {
  etiqueta: string;
  marcada: boolean;
  cambiar: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input
        type="checkbox"
        className="size-4 rounded border-slate-300"
        checked={marcada}
        disabled={disabled}
        onChange={(e) => cambiar(e.target.checked)}
      />
      {etiqueta}
    </label>
  );
}

/** Etiqueta pequeña de estado. */
export function Insignia({ children, tono = 'gris' }: { children: ReactNode; tono?: 'gris' | 'verde' | 'azul' }) {
  const estilos = {
    gris: 'bg-slate-100 text-slate-600',
    verde: 'bg-emerald-50 text-emerald-700',
    azul: 'bg-sky-50 text-sky-700',
  }[tono];
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${estilos}`}>{children}</span>;
}
