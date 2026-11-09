export class Sector14Error extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'Sector14Error';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function fail(code, message, details) {
  throw new Sector14Error(code, message, details);
}

