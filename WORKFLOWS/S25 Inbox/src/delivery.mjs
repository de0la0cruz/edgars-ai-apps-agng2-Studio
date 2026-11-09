import { ERR_DELIVERY_PLANE, ERR_FOURTH_BUS } from './constants.mjs';

const HOST_LOCAL_TOOLS = new Set(['dev-notify', 'notify', 'allowlisted-dev-send', 'dev-send', 'agng-sector9']);
const AIR_TOOLS = new Set(['agng-sector11']);
const FOURTH_BUS = new Set(['cosmos-il-ssh', 'cosmos-inbox-bus.db', 'fourth-bus', 'cosmos-il-bus']);

function destHost(dest = {}) {
  return String(dest.host || dest.destination || dest.endpoint || dest.plane || '').toLowerCase();
}

function isAirDest(dest = {}) {
  const host = destHost(dest);
  if (host === 'air' || host.startsWith('air/') || host.startsWith('air-')) return true;
  if (dest.plane === 'air') return true;
  if (typeof dest.endpoint === 'string' && dest.endpoint.startsWith('AIR/')) return true;
  return false;
}

export function classifyDeliveryPlane(dest = {}) {
  const tool = dest.tool || dest.transport;
  if (FOURTH_BUS.has(tool) || FOURTH_BUS.has(dest.bus) || dest.fourth_bus) {
    const error = new Error(ERR_FOURTH_BUS);
    error.code = ERR_FOURTH_BUS;
    throw error;
  }
  if (isAirDest(dest)) {
    if (HOST_LOCAL_TOOLS.has(tool)) {
      const error = new Error(ERR_DELIVERY_PLANE);
      error.code = ERR_DELIVERY_PLANE;
      throw error;
    }
    return 'air';
  }
  if (AIR_TOOLS.has(tool) && !isAirDest(dest) && (dest.host === 'mini' || dest.plane === 'mini')) {
    const error = new Error(ERR_DELIVERY_PLANE);
    error.code = ERR_DELIVERY_PLANE;
    throw error;
  }
  return 'mini';
}

export function s11ReceiptEstablishesAenAuthority() {
  return false;
}

export function s11ReceiptEstablishesSemanticOutcome() {
  return false;
}

export function visibilityCannotUnlock() {
  return true;
}

export function sector11ReceiptCannotUnlock() {
  return true;
}

export function unknownCannotUnlock() {
  return true;
}
