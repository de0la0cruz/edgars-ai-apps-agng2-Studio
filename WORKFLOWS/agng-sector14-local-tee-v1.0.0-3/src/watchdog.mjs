import { REQUIRED_ROOT_IDS } from './constants.mjs';
import { inspectDeadline } from './state-machine.mjs';
import { fail } from './errors.mjs';

export class Sector14Watchdog {
  constructor({ store, clock, notifier, policy }) {
    for (const method of ['loadRootState', 'writeWatchdogObservation']) {
      if (!store || typeof store[method] !== 'function') fail('ADAPTER_REQUIRED', `watchdog store.${method} is required`);
    }
    if (store.scope !== 'WATCHDOG_LOCAL_OBSERVATIONS_ONLY' ||
        typeof store.commitSlotAdmissions === 'function' ||
        store.liveAenAppend === true || store.authority === 'MINI/G0') {
      fail('WATCHDOG_CUSTODY_FORBIDDEN', 'Watchdog must receive only a read-only state view and local observation sink');
    }
    if (!clock || typeof clock.continuousNs !== 'function' || typeof clock.utcNow !== 'function') {
      fail('ADAPTER_REQUIRED', 'watchdog clock adapters are required');
    }
    if (!notifier || typeof notifier.nudge !== 'function') fail('ADAPTER_REQUIRED', 'watchdog notifier.nudge is required');
    this.store = store;
    this.clock = clock;
    this.notifier = notifier;
    this.policy = policy;
  }

  async inspect({ notifyOnly = true } = {}) {
    if (!notifyOnly) fail('WATCHDOG_NOTIFY_ONLY', 'Watchdog is constitutionally notify-only');
    const observedNs = String(await this.clock.continuousNs());
    const observedUtc = await this.clock.utcNow();
    const observations = [];
    for (const rootId of REQUIRED_ROOT_IDS) {
      const state = await this.store.loadRootState(rootId);
      const result = state
        ? inspectDeadline(state, observedNs, observedUtc, this.policy)
        : { overdue: true, status: 'RED_ROOT_STATE_ABSENT', receipt: null };
      const observation = { root_id: rootId, observed_monotonic_ns: observedNs, observed_utc: observedUtc, ...result };
      await this.store.writeWatchdogObservation(observation);
      if (result.overdue) await this.notifier.nudge({ rootId, reason: result.status });
      observations.push(observation);
    }
    return observations;
  }
}
