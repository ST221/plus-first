'use strict';
// Phone numbers to E.164, one pass over the bytes, no strings.
//
// Digits are copied straight to where the answer will stand, so many answers are finished when the
// line ends. Copying a character and moving on by 0 (noise) or 1 (digit) needs no branch between
// the two, and extensions are read by a small state table.
const fs = require('fs');

// What a byte means in the number part: 0 noise, 1 digit, 2 line feed, 3 plus, 4 anything else.
const kind = new Uint8Array(256).fill(4);
for (const c of ' \t-./()\r') kind[c.charCodeAt(0)] = 0; // a CR stands only before the LF
for (let c = 48; c < 58; c++) kind[c] = 1;
kind[10] = 2;
kind[43] = 3;

// Calling code, 0 when it has a trunk prefix, lengths of the national number.
const table = `1 n 10|20 0 8 9 10|27 0 9|30 n 10|31 0 9|32 0 8 9|33 0 9|34 n 9|39 n 6 7 8 9 10 11|40 0 9|41 0 9
|44 0 9 10|45 n 8|46 0 7 8 9|47 n 8|48 n 9|49 0 6 7 8 9 10 11|51 0 8 9|52 n 10|55 0 10 11|56 n 9|60 0 8 9 10
|61 0 9|64 0 8 9 10|65 n 8|66 0 8 9|81 0 9 10|82 0 8 9 10|84 0 9 10|86 0 10 11|90 0 10|91 0 10|92 0 9 10
|94 0 9|212 0 9|234 0 8 10|254 0 9|351 n 9|353 0 7 8 9|380 0 9|420 n 9|852 n 8|886 0 8 9|966 0 9|971 0 8 9
|972 0 8 9`;

// By the first three digits of a number: bits 0-1 the size of its calling code, 6-11 the lengths
// allowed, 12 the trunk prefix, 13 and up the lowest byte the national number may begin with.
const plan = new Int32Array(1000);
for (const row of table.split('|')) {
  const [code, trunk, ...sizes] = row.trim().split(' ');
  const lowest = code === '1' ? 50 : code === '39' ? 48 : 49;
  let bits = code.length + (trunk === '0' ? 4096 : 0) + (lowest << 13);
  for (const size of sizes) bits += 1 << +size;
  const span = 10 ** (3 - code.length);
  plan.fill(bits, +code * span, (+code + 1) * span);
}

// The rest of a line from its first letter, # or bad character on: next[state * 16 + class].
// Classes: 0 other, 1 blank, 2 digit, 3 line feed, 4 #, 5 dot, 6-12 the letters x e t n s i o.
// States: 0 start, 1-7 inside "ext" and "extension", 8 "ext", 9 a whole marker, 10-15 one to six
// digits, 16 blanks after them, 17 no extension. 18 and 19 end the line: good and INVALID.
const what = new Uint8Array(256);
what[32] = what[9] = what[13] = 1;
for (let c = 48; c < 58; c++) what[c] = 2;
what[10] = 3;
what[35] = 4;
what[46] = 5;
for (let k = 0; k < 7; k++) {
  const c = 'xetnsio'.charCodeAt(k);
  what[c] = what[c - 32] = 6 + k;
}
const next = new Uint8Array(18 * 16).fill(17);
for (let state = 0; state < 18; state++) next[state * 16 + 3] = 19;
const rules = [
  [0, 6, 9], [0, 4, 9], [0, 7, 1], [1, 6, 2], [2, 8, 8], // x, #, e-x-t
  [8, 7, 3], [3, 9, 4], [4, 10, 5], [5, 11, 6], [6, 12, 7], [7, 9, 9], // e-n-s-i-o-n
  [8, 5, 9], [8, 1, 9], [9, 1, 9], [8, 2, 10], [9, 2, 10], // a dot, blanks, the first digit
  [16, 1, 16], [16, 3, 18],
];
for (const [state, what, to] of rules) next[state * 16 + what] = to;
for (let state = 10; state < 16; state++) {
  next[state * 16 + 1] = 16;
  if (state < 15) next[state * 16 + 2] = state + 1;
  next[state * 16 + 3] = 18;
}

// Reads the lines of a from i to end, writes their answers to out from o on, returns the new o.
function run(a, i, end, out, o) {
  while (i < end) {
    // Without a plus the likeliest answer is +1 and the ten digits: leave room for the 1.
    let plus = a[i] === 43;
    let s = o + 2;
    if (plus) {
      s = o + 1;
      i++;
    }
    let p = s;
    let good = true;
    for (;;) {
      let c = a[i++];
      let k = kind[c];
      while (k < 2) {
        out[p] = c;
        p += k;
        c = a[i++];
        k = kind[c];
      }
      if (k === 2) break;
      if (k === 3 && p === s && !plus) plus = true;
      else {
        let state = next[what[c]];
        while (state < 18) state = next[state * 16 + what[a[i++]]];
        good = state === 18;
        break;
      }
    }
    if (good) {
      let q = s; // where the calling code begins
      if (!plus) {
        if (out[s] === 48) {
          if (out[s + 1] === 48) q = s + 2;
          else if (out[s + 1] === 49 && out[s + 2] === 49) q = s + 3;
          else q = p;
        } else if (p - s === 10 && out[s] > 49) {
          out[o] = 43;
          out[o + 1] = 49;
          out[p] = 10;
          o = p + 1;
          continue;
        }
      }
      if (p - q > 7) { // the shortest numbers have eight digits
        const x = out[q];
        const y = out[q + 1];
        const z = out[q + 2];
        const bits = plan[x * 100 + y * 10 + z - 5328];
        const code = bits & 3;
        let r = q + code; // where the national number begins
        if ((bits & 4096) !== 0 && out[r] === 48) r++;
        const size = p - r;
        if (size < 12 && size > 5 && (bits >> size & 1) !== 0 && out[r] >= bits >> 13) {
          const to = o + 1 + code;
          for (let j = 0; j < 11; j++) out[to + j] = out[r + j]; // a fixed count predicts well
          out[o] = 43;
          out[o + 1] = x;
          if (code > 1) {
            out[o + 2] = y;
            if (code > 2) out[o + 3] = z;
          }
          o = to + size;
          out[o++] = 10;
          continue;
        }
      }
    }
    out[o] = 73;
    out[o + 1] = 78;
    out[o + 2] = 86;
    out[o + 3] = 65;
    out[o + 4] = 76;
    out[o + 5] = 73;
    out[o + 6] = 68;
    out[o + 7] = 10;
    o += 8;
  }
  return o;
}

const name = fs.readdirSync('/input')[0];
const file = fs.openSync('/input/' + name, 'r');
const size = fs.fstatSync(file).size;
const text = new Uint8Array(size + 1);
let have = 0;
for (let got; have < size && (got = fs.readSync(file, text, have, size - have, null)) > 0;) have += got;
if (have > 0 && text[have - 1] !== 10) text[have++] = 10;

const answers = new Uint8Array(have * 8 + 80);
let at = 0;
let total = 0;
function step(most) {
  let stop = Math.min(have, at + most);
  while (text[stop - 1] !== 10) stop++;
  total = run(text, at, stop, answers, total);
  at = stop;
}

// A few short calls make V8 compile run() on its own thread. Scanning on in slow code meanwhile
// would cost more CPU than it gets done, so leave the CPU to the compiler until a short call shows
// that the fast code is in place. Only the time depends on this, never the answers.
for (let k = 0; k < 6 && at < have; k++) step(4096);
if (have - at > 65536) {
  const nap = new Int32Array(new SharedArrayBuffer(4));
  let from = process.hrtime();
  step(2048);
  const slow = process.hrtime(from)[1];
  for (let k = 0; k < 60 && at < have; k++) {
    Atomics.wait(nap, 0, 0, 0.3);
    from = process.hrtime();
    step(1024);
    if (process.hrtime(from)[1] * 4 < slow) break;
  }
}
while (at < have) step(65536);

const to = fs.openSync('/output/' + name.slice(0, -3) + '.out', 'w');
for (let done = 0; done < total;) done += fs.writeSync(to, answers, done, total - done);
process.reallyExit(0);
