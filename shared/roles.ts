export const ROLES = ['administrador', 'ventas', 'contabilidad', 'rrhh', 'trabajador'] as const;
export type Rol = (typeof ROLES)[number];

/** Roles del equipo que usa el ERP. El rol trabajador solo entra a su portal. */
export const ROLES_INTERNOS = ['administrador', 'ventas', 'contabilidad', 'rrhh'] as const satisfies readonly Rol[];
export type RolInterno = (typeof ROLES_INTERNOS)[number];

/** Quienes ven y mantienen las fichas, contratos y vacaciones de los trabajadores. */
export const ROLES_RRHH = ['administrador', 'rrhh'] as const satisfies readonly Rol[];

export const NOMBRE_ROL: Record<Rol, string> = {
  administrador: 'Administrador',
  ventas: 'Ventas',
  contabilidad: 'Contabilidad',
  rrhh: 'Recursos humanos',
  trabajador: 'Trabajador (portal)',
};

export function esRolInterno(rol: Rol): rol is RolInterno {
  return (ROLES_INTERNOS as readonly Rol[]).includes(rol);
}
