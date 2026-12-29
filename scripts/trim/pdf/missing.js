const fill = (target, methods) => {
  for (const [name, value] of Object.entries(methods))
    if (!target[name])
      Object.defineProperty(target, name, { value, configurable: true, writable: true });
};

const keyed = {
  getOrInsertComputed(key, create) {
    if (!this.has(key)) this.set(key, create(key));
    return this.get(key);
  },
};

fill(Map.prototype, keyed);
fill(WeakMap.prototype, keyed);
fill(Math, { sumPrecise: (values) => values.reduce((sum, value) => sum + value, 0) });
fill(Promise, { try: async (action, ...args) => action(...args) });
fill(Set.prototype, {
  intersection(other) {
    return new Set([...this].filter((item) => other.has(item)));
  },
  union(other) {
    return new Set([...this, ...other]);
  },
});
fill(Uint8Array.prototype, {
  toHex() {
    return Array.from(this, (byte) => byte.toString(16).padStart(2, '0')).join('');
  },
});
fill(URL, {
  parse(url, base) {
    try {
      return new URL(url, base);
    } catch {
      return null;
    }
  },
});
