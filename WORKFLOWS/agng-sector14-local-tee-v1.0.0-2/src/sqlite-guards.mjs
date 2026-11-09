import { fail } from './errors.mjs';

export const SQLITE_CONNECTION_GUARDS = Object.freeze({
  foreignKeys: true,
  recursiveTriggers: true,
  journalMode: 'wal',
  synchronous: 'FULL',
  synchronousValue: 2,
  busyTimeoutMs: 5000,
  verifiedEveryTransaction: true,
});

export function assertSqliteConnectionGuards(value) {
  const expectedKeys = Object.keys(SQLITE_CONNECTION_GUARDS).sort();
  const actualKeys = value && typeof value === 'object' && !Array.isArray(value)
    ? Object.keys(value).sort()
    : [];
  if (actualKeys.length !== expectedKeys.length ||
      actualKeys.some((key, index) => key !== expectedKeys[index]) ||
      expectedKeys.some((key) => value[key] !== SQLITE_CONNECTION_GUARDS[key])) {
    fail(
      'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
      'SQLite constitutional connections require verified foreign keys, recursive triggers, WAL, FULL/2 synchronous durability, and a 5000ms busy timeout',
    );
  }
  return value;
}

function bootstrapFailure(detail) {
  fail(
    'SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED',
    `SQLite constitutional connection bootstrap/readback failed${detail ? `: ${detail}` : ''}`,
  );
}

function pragmaScalar(database, pragma, expectedColumn = pragma) {
  let row;
  try {
    row = database.prepare(`PRAGMA ${pragma}`).get();
  } catch (error) {
    bootstrapFailure(error?.message ?? `unable to read PRAGMA ${pragma}`);
  }
  if (!row || !(expectedColumn in row)) bootstrapFailure(`missing PRAGMA ${pragma} readback`);
  return row[expectedColumn];
}

// Production adapters call this once immediately after opening each SQLite
// connection, outside a transaction and before preparing constitutional SQL.
// The returned metadata is the exact measured adapter marker; it is not a
// substitute for calling verifySqliteConnectionBootstrap again immediately
// before every protected transaction.
export function bootstrapSqliteConnection(database) {
  if (!database || typeof database.exec !== 'function' || typeof database.prepare !== 'function') {
    bootstrapFailure('database does not expose synchronous exec/prepare readback');
  }
  if (database.isTransaction === true) bootstrapFailure('bootstrap attempted inside a transaction');
  try {
    database.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA recursive_triggers=ON;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=5000;
    `);
  } catch (error) {
    bootstrapFailure(error?.message ?? 'unable to set constitutional PRAGMAs');
  }
  verifySqliteConnectionBootstrap(database);
  return SQLITE_CONNECTION_GUARDS;
}

export function verifySqliteConnectionBootstrap(database) {
  if (!database || typeof database.prepare !== 'function') {
    bootstrapFailure('database does not expose PRAGMA readback');
  }
  if (database.isTransaction === true) bootstrapFailure('guard verification attempted inside a transaction');
  const foreignKeys = pragmaScalar(database, 'foreign_keys');
  const recursiveTriggers = pragmaScalar(database, 'recursive_triggers');
  const journalMode = pragmaScalar(database, 'journal_mode');
  const synchronousValue = pragmaScalar(database, 'synchronous');
  const busyTimeoutMs = pragmaScalar(database, 'busy_timeout', 'timeout');
  if (foreignKeys !== 1 || recursiveTriggers !== 1 ||
      String(journalMode).toLowerCase() !== 'wal' || synchronousValue !== 2 ||
      busyTimeoutMs !== 5000) {
    bootstrapFailure(
      `foreign_keys=${foreignKeys}, recursive_triggers=${recursiveTriggers}, ` +
      `journal_mode=${journalMode}, synchronous=${synchronousValue}, busy_timeout=${busyTimeoutMs}`,
    );
  }
  return SQLITE_CONNECTION_GUARDS;
}
