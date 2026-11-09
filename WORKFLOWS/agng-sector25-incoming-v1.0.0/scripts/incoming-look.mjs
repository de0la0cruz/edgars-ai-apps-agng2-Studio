#!/usr/bin/env node
/**
 * Six-seat present glance. LOOK only. Cross-sink: to[] is dest, not folder.
 * Never writes. Never sends.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contract = JSON.parse(
  await readFile(resolve(root, "config/incoming.v1.json"), "utf8"),
);

const HOURS = Number(contract.freshHours) || 24;
const SEATS = contract.seats;
const SINK = contract.sink;
const want = (process.argv[2] || "").trim().toUpperCase();

function worktreeRoot() {
  return resolve(root, "../..");
}

function normalize(raw) {
  if (!raw) return null;
  let key = String(raw).trim();
  if (key.includes("/")) key = key.split("/").pop();
  key = key.toUpperCase().replace(/_/g, "-");
  if (key.startsWith("M-")) key = key.slice(2);
  if (key.startsWith("MINI-")) key = key.slice(5);
  return SEATS.includes(key) ? key : null;
}

function destSeats(obj) {
  const raw = obj?.to;
  const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out = [];
  for (const item of items) {
    const n = normalize(item);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

async function payloads(dir) {
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (name.startsWith(".") || name.endsWith(".sha256") || name.endsWith(".ready")) continue;
    out.push({ name, abs: resolve(dir, name) });
  }
  return out;
}

async function scanSeat(seat) {
  const wt = worktreeRoot();
  const rec = {
    seat,
    sink: SINK[seat],
    path: resolve(wt, ".agng/inbox", SINK[seat], "incoming"),
    present: false,
    n_visible: 0,
    n_fresh: 0,
    n_addressed: 0,
    issued_by: [],
    newest: null,
    cross_sink: true,
  };
  const cutoff = Date.now() - HOURS * 3600 * 1000;
  const issued = new Set();
  let newestM = -1;
  const seen = new Set();
  const own = await payloads(rec.path);
  rec.present = own.length > 0 || true;
  rec.n_visible = own.length;
  for (const src of SEATS) {
    const dir = resolve(wt, ".agng/inbox", SINK[src], "incoming");
    for (const { name, abs } of await payloads(dir)) {
      if (seen.has(name)) continue;
      seen.add(name);
      let mtime;
      try {
        mtime = (await stat(abs)).mtimeMs;
      } catch {
        continue;
      }
      if (mtime < cutoff) continue;
      rec.n_fresh += 1;
      let obj = null;
      if (name.endsWith(".json")) {
        try {
          obj = JSON.parse(await readFile(abs, "utf8"));
        } catch {
          obj = null;
        }
      }
      const dests = destSeats(obj);
      const addressed = dests.includes(seat);
      if (!addressed) continue;
      rec.n_addressed += 1;
      const ib = obj?.issuedBy || obj?.issued_by;
      if (ib) issued.add(String(ib));
      if (mtime > newestM) {
        newestM = mtime;
        rec.newest = {
          name,
          fromSink: src,
          issuedBy: ib || null,
          issuedAt: obj?.issuedAtUtc || obj?.issuedAt || new Date(mtime).toISOString(),
          to: obj?.to || null,
          addressed: true,
        };
      }
    }
  }
  rec.issued_by = [...issued].sort();
  return rec;
}

const seats = want ? [want] : SEATS;
if (want && !SEATS.includes(want)) {
  process.stderr.write(`not an S25 incoming seat: ${want}\n`);
  process.exitCode = 2;
} else {
  const rows = [];
  for (const seat of seats) rows.push(await scanSeat(seat));
  const out = {
    ok: true,
    look: true,
    schema: "agng.sector25.incoming.look/1.1",
    protocol: contract.protocol,
    hours: HOURS,
    note: "to[] is dest · folder is not dest · incoming ≠ actuator",
    rows,
  };
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
  for (const row of rows) {
    const newest = row.newest?.name || "—";
    process.stderr.write(
      `${row.seat}: ${row.n_addressed} addressed / ${row.n_fresh} fresh-any / ${row.n_visible} own-visible · issuedBy ${row.issued_by.join(",") || "—"} · newest ${newest}\n`,
    );
  }
}
