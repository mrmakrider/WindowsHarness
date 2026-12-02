/**
 * featureFlags.js — Feature-flag gate for the modernization cutover.
 *
 * Read from a provided storage (`get`), so the live classic UI is untouched
 * until a migration slice is flipped on. Flags are per-slice, enabling the
 * strangler-fig rollout (worker bus, apiClient, FSM, eventLog) independently.
 */
export function createFeatureFlags({ get = () => null, defaults = {} } = {}) {
  const read = (key, fallback = false) => {
    const value = get(key);
    if (value == null) return fallback;
    if (typeof value === 'boolean') return value;
    return value === '1' || value === 'true' || value === 'on';
  };

  return {
    enabled: name => read(`harness.feature.${name}`, Boolean(defaults[name])),
    migration: {
      get worker() {
        return read('harness.migration.worker');
      },
      get apiClient() {
        return read('harness.migration.apiClient');
      },
      get fsm() {
        return read('harness.migration.fsm');
      },
      get eventLog() {
        return read('harness.migration.eventLog');
      },
    },
  };
}
