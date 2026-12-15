export const ROLES = ['administrador', 'ventas', 'contabilidad'] as const;
export type Rol = (typeof ROLES)[number];

export const NOMBRE_ROL: Record<Rol, string> = {
  administrador: 'Administrador',
  ventas: 'Ventas',
  contabilidad: 'Contabilidad',
};
