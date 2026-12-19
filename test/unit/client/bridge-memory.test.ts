import { describe, expect, it } from 'vitest';
import {
  rememberBridgeFlag,
  rememberedBridgeFlag,
  type FlagStore,
} from '../../../src/client/lib/bridgeMemory';

const URL_A = 'https://bridge.example.net';
const URL_B = 'https://other.example.net';

const memory = (): FlagStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
};

describe('what this device saw last of a bridge', () => {
  it('is kept per flag with the bridge address and read back only for it', () => {
    const store = memory();
    expect(rememberedBridgeFlag('camera', URL_A, store)).toBeUndefined();
    rememberBridgeFlag('camera', URL_A, false, store);
    rememberBridgeFlag('plug', URL_A, true, store);
    expect(rememberedBridgeFlag('camera', URL_A, store)).toBe(false);
    expect(rememberedBridgeFlag('plug', URL_A, store)).toBe(true);
    expect(rememberedBridgeFlag('camera', URL_B, store)).toBeUndefined();
    rememberBridgeFlag('camera', URL_A, true, store);
    expect(rememberedBridgeFlag('camera', URL_A, store)).toBe(true);
  });

  it('reads nothing from a broken or missing store, and a full store throws nothing', () => {
    const store = memory();
    store.data.set('bridge-camera', '{broken');
    expect(rememberedBridgeFlag('camera', URL_A, store)).toBeUndefined();
    store.data.set('bridge-camera', JSON.stringify({ url: URL_A, value: 'no' }));
    expect(rememberedBridgeFlag('camera', URL_A, store)).toBeUndefined();
    expect(rememberedBridgeFlag('plug', URL_A, null)).toBeUndefined();
    const full: FlagStore = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() => rememberBridgeFlag('plug', URL_A, true, full)).not.toThrow();
  });
});
