/**
 * Exact decimal arithmetic on money strings ("135.00"). Money never goes
 * through floats: 0.1 + 0.2 must be 0.30.
 */

/** Exact decimal sum of money strings ("135.00"), never through floats. */
export function sumDecimal(values: string[]): string {
  let scale = 0;
  for (const v of values) {
    const frac = v.trim().split(".")[1];
    if (frac) scale = Math.max(scale, frac.length);
  }
  let total = BigInt(0);
  for (const v of values) total += toMinor(v, scale);
  return fromMinor(total, scale);
}

export function toMinor(v: string, scale: number): bigint {
  const s = v.trim();
  const neg = s.startsWith("-");
  const [int, frac = ""] = s.replace(/^[-+]/, "").split(".");
  const digits = (int || "0") + frac.padEnd(scale, "0").slice(0, scale);
  const n = BigInt(digits || "0");
  return neg ? -n : n;
}

export function fromMinor(n: bigint, scale: number): string {
  const neg = n < BigInt(0);
  const abs = (neg ? -n : n).toString().padStart(scale + 1, "0");
  const out = scale ? `${abs.slice(0, -scale)}.${abs.slice(-scale)}` : abs;
  return neg ? `-${out}` : out;
}
