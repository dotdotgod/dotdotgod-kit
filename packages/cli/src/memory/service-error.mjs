export class DotdotgodServiceError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'DotdotgodServiceError';
    this.code = code;
  }

  static from(error, code) {
    if (error instanceof DotdotgodServiceError) return error;
    return new DotdotgodServiceError(error?.code ?? code, error instanceof Error ? error.message : String(error), { cause: error });
  }
}
