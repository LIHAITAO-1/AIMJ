export function createId(): string {
  const runtimeCrypto = getRuntimeCrypto();
  if (runtimeCrypto?.randomUUID && !isAimjPolyfill(runtimeCrypto.randomUUID)) {
    return runtimeCrypto.randomUUID();
  }

  const randomPart = randomBase36(16);
  const timePart = Date.now().toString(36);
  return `aimj_${timePart}_${randomPart}`;
}

export function ensureRandomUuidPolyfill(): void {
  const runtimeCrypto = getRuntimeCrypto();
  if (!runtimeCrypto) return;
  if (typeof runtimeCrypto.randomUUID === "function" && !isAimjPolyfill(runtimeCrypto.randomUUID)) return;

  const polyfill = () => {
    const randomPart = randomBase36(16);
    const timePart = Date.now().toString(36);
    return `aimj_${timePart}_${randomPart}`;
  };
  Object.defineProperty(polyfill, "__aimjPolyfill", {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });

  runtimeCrypto.randomUUID = polyfill;
}

type RuntimeCryptoLike = {
  randomUUID?: () => string;
  getRandomValues?: <T extends ArrayBufferView | null>(array: T) => T;
};

function getRuntimeCrypto(): RuntimeCryptoLike | null {
  if (typeof globalThis === "undefined") return null;
  const value = (globalThis as { crypto?: RuntimeCryptoLike }).crypto;
  return value || null;
}

function isAimjPolyfill(fn: (() => string) | undefined): boolean {
  if (!fn) return false;
  return Boolean((fn as (() => string) & { __aimjPolyfill?: boolean }).__aimjPolyfill);
}

function randomBase36(length: number): string {
  const runtimeCrypto = getRuntimeCrypto();
  if (runtimeCrypto?.getRandomValues) {
    const bytes = new Uint8Array(length);
    runtimeCrypto.getRandomValues(bytes);
    return Array.from(bytes, (item) => (item % 36).toString(36)).join("");
  }

  let output = "";
  while (output.length < length) {
    output += Math.random().toString(36).slice(2);
  }
  return output.slice(0, length);
}
