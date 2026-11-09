export class RecoveryMiss extends Error {
  constructor(code) { super(code); this.code = code; }
}
export const need = (ok, code) => { if (!ok) throw new RecoveryMiss(code); };
export function json(bytes, code = 'JSON_INVALID') {
  try { return JSON.parse(bytes); } catch { throw new RecoveryMiss(code); }
}
export function typed(error) {
  if (error instanceof RecoveryMiss) return error;
  if (error?.errcode === 5 || error?.errcode === 6 || /database is (locked|busy)/i.test(error?.message ?? ''))
    return new RecoveryMiss('SQLITE_BUSY_NO_RECOVERY_EFFECT');
  return new RecoveryMiss('RECOVERY_BOUNDARY_FAILURE'); // no unredacted exception bodies
}

