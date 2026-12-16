/** Error de una regla del negocio, con el código HTTP y el campo al que se refiere. */
export class ErrorNegocio extends Error {
  constructor(
    message: string,
    public estado = 400,
    public campo?: string,
  ) {
    super(message);
  }
}
