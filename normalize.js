'use strict';
// Phone numbers to E.164, one pass over the bytes, no strings.
//
// The digits of a line go to a small buffer. The prefix, the calling code, the trunk 0 and the
// length are then worked out by arithmetic and tables, so that a line takes one hard-to-predict
// branch, good or INVALID, in place of ten.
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

// By the first three digits of a number: bits 6-11 the lengths allowed, 12 the trunk prefix, 13-19
// the lowest byte the national number may begin with, 20-21 the size of the calling code.
const plan = new Int32Array(1024);
for (const row of table.split('|')) {
  const [code, trunk, ...sizes] = row.trim().split(' ');
  const lowest = code === '1' ? 50 : code === '39' ? 48 : 49;
  let bits = (code.length << 20) + (trunk === '0' ? 4096 : 0) + (lowest << 13);
  for (const size of sizes) bits += 1 << +size;
  const span = 10 ** (3 - code.length);
  plan.fill(bits, +code * span, (+code + 1) * span);
}

// How many digits stand before the calling code in a number without a plus, by its first three:
// 00 and 011 are dropped; any other 0 leads past all the digits, which makes the number INVALID.
const lead = new Uint8Array(1024);
lead.fill(200, 0, 100);
lead.fill(2, 0, 10);
lead[11] = 3;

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
// d holds a "1" at 3 and the digits of the line from 4 on. (x - 1 >>> 31 is 1 when x is 0, and
// x - y >>> 31 is 1 when x is less than y.) The first idle turns of the loop do nothing: see below.
function run(a, i, end, out, o, d, kind, plan, lead, what, next, idle) {
  while (i < end) {
    if (idle > 0) {
      idle--;
      continue;
    }
    let plus = (a[i] ^ 43) - 1 >>> 31;
    i += plus;
    let p = 4;
    for (;;) {
      let c = a[i++];
      let k = kind[c];
      while (k < 2) {
        d[p] = c; // stored always, kept if it is a digit
        p += k;
        c = a[i++];
        k = kind[c];
      }
      if (k === 2) break;
      if (k === 3 && p === 4 && plus === 0) plus = 1;
      else {
        let state = next[what[c]];
        while (state < 18) state = next[state * 16 + what[a[i++]]];
        if (state !== 18) p = 4; // no digits: INVALID
        break;
      }
    }
    // The number begins at q. Ten digits, no plus, the first 2 to 9: at the 1 before them.
    const first = d[4];
    const ten = (p ^ 14) - 1 >>> 31 & 49 - first >>> 31 & (plus ^ 1);
    const q = 4 - ten + (lead[first * 100 + d[5] * 10 + d[6] - 5328 & 1023] & plus - 1);
    const x = d[q];
    const y = d[q + 1];
    const z = d[q + 2];
    const bits = plan[x * 100 + y * 10 + z - 5328 & 1023];
    const code = bits >> 20;
    let r = q + code; // the national number begins here, or after its trunk 0
    r += bits >> 12 & d[r] - 49 >>> 31;
    const size = p - r;
    // An allowed length, from 0 to 11, and a first digit that is not too low.
    if ((bits >> size & ((size | 11 - size) >>> 31 ^ 1) & (bits >> 13 & 127) - 1 - d[r] >>> 31) !== 0) {
      out[o] = 43;
      out[o + 1] = x;
      out[o + 2] = y;
      out[o + 3] = z;
      o += 1 + code;
      for (let j = 0; j < 11; j++) out[o + j] = d[r + j]; // a fixed count predicts well
      o += size;
      out[o++] = 10;
    } else {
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
  }
  return o;
}

// The file goes through one window: fresh memory costs time too.
const WINDOW = 131072;
const name = fs.readdirSync('/input')[0];
const file = fs.openSync('/input/' + name, 'r');
const to = fs.openSync('/output/' + name.slice(0, -3) + '.out', 'w');
const text = new Uint8Array(WINDOW + 1);
const answers = new Uint8Array(WINDOW * 8 + 80);
const digits = new Uint8Array(256 + 8);
digits[3] = 49;
let have = 0; // bytes read, up to the last line feed
let kept = 0; // bytes of an unfinished line after them
let total = 0;

function fill() {
  text.copyWithin(0, have, have + kept);
  let size = kept;
  for (;;) {
    const got = fs.readSync(file, text, size, WINDOW - size, null);
    if (got === 0) {
      if (size > 0 && text[size - 1] !== 10) text[size++] = 10;
      have = size;
      break;
    }
    size += got;
    have = text.lastIndexOf(10, size - 1) + 1;
    if (have > 0) break;
  }
  kept = size - have;
}

// V8 compiles run() on a thread of its own once the loop has gone round often enough, whatever the
// turns did. Scanning the file until then, in slow code, takes more time than those lines are worth.
// So a few made-up lines show V8 every path of the loop, idle turns bring it to the point of
// compiling, and the CPU is left to the compiler until the idle turns get fast.
// Only the time depends on this, never the answers.
const TURNS = 1000; // with 2,000, V8 compiles the loop a second time
const sample = Buffer.from(`+1 (212) 555-0123 x12
020 7946-0018\t\r
 (+44) (0)20 7946 0018
0033 1 23 45 67 89#7 \n(415) 555.2671 ext. 9
011 44 20 7946 0018 extension 123456
+49 abc
+999 1
2125550123 ext
12+3
`);

function idleTurns(lines) {
  const from = process.hrtime();
  run(lines, 0, 1, answers, 0, digits, kind, plan, lead, what, next, TURNS); // then one line
  const [seconds, rest] = process.hrtime(from);
  return seconds * 1e9 + rest;
}

function warmUp() {
  const lines = new Uint8Array(sample);
  let slow = 1e9; // the least time in slow code: one reading alone may be far too long
  for (let k = 0; k < 4; k++) {
    const time = idleTurns(lines);
    if (k === 3 && time * 2 < slow) return; // compiled already: this thread was held up
    slow = Math.min(slow, time);
    // Not the first time only: V8 starts to note what it sees after a call or two.
    run(lines, 0, lines.length, answers, 0, digits, kind, plan, lead, what, next, 0);
  }
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (let k = 0; k < 40; k++) {
    Atomics.wait(nap, 0, 0, k === 0 ? 2 : 0.2);
    if (idleTurns(lines) * 2 < slow) break;
  }
}

fill();
if (have > 65536) warmUp();
while (have > 0) {
  total = run(text, 0, have, answers, 0, digits, kind, plan, lead, what, next, 0);
  for (let done = 0; done < total;) done += fs.writeSync(to, answers, done, total - done);
  total = 0;
  fill();
}
process.reallyExit(0);
