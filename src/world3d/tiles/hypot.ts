/**
 * Math.hypot of two numbers, to the last bit. The engine's own divides by the larger of them too, but
 * it takes any number of arguments and makes an array for them on every call, and a tile asks for
 * lengths by the million.
 */
export function hypot(x: number, y: number) {
  const a = Math.abs(x), b = Math.abs(y), max = a > b ? a : b;
  if (!(max > 0)) return a + b;
  const p = a / max, q = b / max;
  return Math.sqrt(p * p + q * q) * max;
}
