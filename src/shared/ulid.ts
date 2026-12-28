// Crockford base32: 10 time characters (48-bit ms) + 16 random characters (80 bits).
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_LENGTH = 10;
const RANDOM_LENGTH = 16;
const BASE = ALPHABET.length;

// Kept between calls so IDs made in the same millisecond still sort in creation order.
let lastTime = -1;
let lastRandom: number[] = [];

function encodeTime(time: number): string {
  let out = '';
  for (let rest = time, i = 0; i < TIME_LENGTH; i++, rest = Math.floor(rest / BASE)) {
    out = ALPHABET.charAt(rest % BASE) + out;
  }
  return out;
}

function randomDigits(): number[] {
  return Array.from(crypto.getRandomValues(new Uint8Array(RANDOM_LENGTH)), (byte) => byte % BASE);
}

/** Adds one to the base32 digits, so a ULID made in the same millisecond still sorts after. */
function increment(digits: readonly number[]): number[] {
  const next = [...digits];
  for (let i = next.length - 1; i >= 0; i--) {
    const digit = next[i] ?? 0;
    if (digit < BASE - 1) {
      next[i] = digit + 1;
      return next;
    }
    next[i] = 0;
  }
  // shortcut: 80 random bits wrapped around within one ms; practically unreachable.
  return randomDigits();
}

/** A time-sortable unique ID. IDs made later, or later in the same millisecond, sort after. */
export function ulid(now: number = Date.now()): string {
  lastRandom = now === lastTime ? increment(lastRandom) : randomDigits();
  lastTime = now;
  return encodeTime(now) + lastRandom.map((digit) => ALPHABET.charAt(digit)).join('');
}
