import { ERR_DELIVERY_PLANE, ERR_FOURTH_BUS, SURFACES, UNDOCUMENTED_MUTATION } from './constants.mjs';
import { classifyDeliveryPlane } from './delivery.mjs';

const ALLOWED = new Set(Object.values(SURFACES));

const UNDOCUMENTED = [
  'pane-spool-markdown',
  '.agng/inbox/',
  'direct-redis',
  'direct-s9-spool-json',
  'direct-s11-inbox-files',
  'screen-stuff',
  'fourth-bus',
  'cosmos-inbox-bus.db'
];

export function classifySurface(name) {
  if (ALLOWED.has(name)) return { class: 'existing', name, fourthBus: false };
  const error = new Error(ERR_FOURTH_BUS);
  error.code = ERR_FOURTH_BUS;
  throw error;
}

export function classifyWrite(target) {
  if (target === 'cosmos-il-ssh' || target === 'cosmos-il-bus') {
    const error = new Error(ERR_FOURTH_BUS);
    error.code = ERR_FOURTH_BUS;
    throw error;
  }
  if (UNDOCUMENTED.some((item) => String(target).includes(item) || target === item)) {
    return { allowed: false, class: UNDOCUMENTED_MUTATION };
  }
  if (target === 'dev-notify' || target === 'allowlisted-dev-send' || target === 'agng-sector9' || target === 'agng-sector11') {
    return { allowed: true, class: 'documented-transport', fourthBus: false };
  }
  return { allowed: false, class: UNDOCUMENTED_MUTATION };
}

export function classifyHostLocalVersusAir(dest) {
  return classifyDeliveryPlane(dest);
}

export { ERR_DELIVERY_PLANE };

export function isFourthBus(name) {
  try {
    classifySurface(name);
    return false;
  } catch (error) {
    return error.code === ERR_FOURTH_BUS;
  }
}
