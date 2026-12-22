'use strict';
// Phone numbers to E.164, one pass over the bytes, no strings.
//
// The digits of a line go to a small buffer. The prefix, the calling code, the trunk 0 and the
// length are then worked out by arithmetic and tables, so that a line takes one hard-to-predict
// branch, its end, in place of ten. INVALID stands before the digits in the buffer, so that good
// and bad lines are answered by the same copy.
const fs = require('fs');

// What a byte means in the number part: 0 noise, 1 digit, 2 line feed, 3 plus, 4 anything else.
const kind = new Uint8Array(256).fill(4);
for (const c of ' \t-./()\r') kind[c.charCodeAt(0)] = 0; // a CR stands only before the LF
for (let c = 48; c < 58; c++) kind[c] = 1;
kind[10] = 2;
kind[43] = 3;

// Each calling code with a number: bit k stands for a national number of k digits, bit 12 for a
// trunk prefix 0. For example 44 has the trunk prefix and 9 or 10 digits: 4096 + 512 + 1024. (Numbers,
// not text to split: that took 0.15 ms a run.)
const codes = [
  1, 1024, 20, 5888, 27, 4608, 30, 1024, 31, 4608, 32, 4864, 33, 4608, 34, 512, 39, 4032, 40, 4608,
  41, 4608, 44, 5632, 45, 256, 46, 4992, 47, 256, 48, 512, 49, 8128, 51, 4864, 52, 1024, 55, 7168,
  56, 512, 60, 5888, 61, 4608, 64, 5888, 65, 256, 66, 4864, 81, 5632, 82, 5888, 84, 5632, 86, 7168,
  90, 5120, 91, 5120, 92, 5632, 94, 4608, 212, 4608, 234, 5376, 254, 4608, 351, 512, 353, 4992,
  380, 4608, 420, 512, 852, 256, 886, 4864, 966, 4608, 971, 4864, 972, 4864,
];

// By the first three digits of a number: bits 6-11 the lengths allowed, 12 the trunk prefix, 13-19
// the lowest byte the national number may begin with, 20-21 the size of the calling code.
const plan = new Int32Array(1024);
for (let k = 0; k < codes.length; k += 2) {
  const code = codes[k];
  const size = code < 10 ? 1 : code < 100 ? 2 : 3;
  const span = size === 1 ? 100 : size === 2 ? 10 : 1;
  const lowest = code === 1 ? 50 : code === 39 ? 48 : 49;
  const bits = (size << 20) + (lowest << 13) + codes[k + 1];
  if (size === 3) plan[code] = bits;
  else plan.fill(bits, code * span, (code + 1) * span);
}

// How many digits stand before the calling code in a number without a plus, by its first three:
// 00 and 011 are dropped; any other 0 leads past all the digits, which makes the number INVALID.
const lead = new Uint8Array(1024);
lead.fill(200, 0, 100);
lead.fill(2, 0, 10);
lead[11] = 3;

// The rest of a line from its first letter, # or bad character on: next[state * 13 + class]
// is the next state times 13.
// Classes: 0 other, 1 blank, 2 digit, 3 line feed, 4 #, 5 dot, 6-12 the letters x e t n s i o.
// States: 0 start, 1-7 inside "ext" and "extension", 8 "ext", 9 a whole marker, 10-15 one to six
// digits, 16 blanks after them, 17 no extension. 234 and 235 end the line: good and INVALID.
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
const next = new Uint8Array(18 * 13).fill(17 * 13);
for (let state = 0; state < 18; state++) next[state * 13 + 3] = 235;
const rules = [
  [0, 6, 9], [0, 4, 9], [0, 7, 1], [1, 6, 2], [2, 8, 8], // x, #, e-x-t
  [8, 7, 3], [3, 9, 4], [4, 10, 5], [5, 11, 6], [6, 12, 7], [7, 9, 9], // e-n-s-i-o-n
  [8, 5, 9], [8, 1, 9], [9, 1, 9], [8, 2, 10], [9, 2, 10], // a dot, blanks, the first digit
  [16, 1, 16], [16, 3, 18],
];
for (const [state, what, to] of rules) next[state * 13 + what] = to * 13;
for (let state = 10; state < 16; state++) {
  next[state * 13 + 1] = 16 * 13;
  if (state < 15) next[state * 13 + 2] = (state + 1) * 13;
  next[state * 13 + 3] = 18 * 13;
}

// Reads the lines of a from i to end, writes their answers to out from o on, returns the new o.
// d holds INVALID at 0, a "1" at 11 and the digits of the line from 12 on; outs and ds are views of
// out and d that copy four bytes at a time. (x - 1 >>> 31 is 1 when x is 0, and
// x - y >>> 31 is 1 when x is less than y.) The first idle turns of the loop do nothing: see below.
function run(a, i, end, out, o, d, kind, plan, lead, what, next, idle, outs, ds) {
  while (i < end) {
    if (idle > 0) {
      idle--;
      continue;
    }
    let plus = (a[i] ^ 43) - 1 >>> 31;
    i += plus;
    let p = 12;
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
      if (k === 3 && p === 12 && plus === 0) plus = 1;
      else {
        let state = next[what[c]];
        while (state < 234) state = next[state + what[a[i++]]];
        if (state !== 234) p = 12; // no digits: INVALID
        break;
      }
    }
    // The number begins at q. Ten digits, no plus, the first 2 to 9: at the 1 before them.
    const first = d[12];
    const ten = (p ^ 22) - 1 >>> 31 & 49 - first >>> 31 & (plus ^ 1);
    const q = 12 - ten + (lead[first * 100 + d[13] * 10 + d[14] - 5328 & 1023] & plus - 1);
    const x = d[q];
    const y = d[q + 1];
    const z = d[q + 2];
    const bits = plan[x * 100 + y * 10 + z - 5328 & 1023];
    const code = bits >> 20;
    let r = q + code; // the national number begins here, or after its trunk 0
    r += bits >> 12 & d[r] - 49 >>> 31;
    const size = p - r;
    // 1 for an allowed length, from 0 to 11, and a first digit that is not too low; else 0.
    const good = bits >> size & ((size | 11 - size) >>> 31 ^ 1) & (bits >> 13 & 127) - 1 - d[r] >>> 31;
    outs.setUint32(o, 43 << 24 | x << 16 | y << 8 | z);
    o += 1 + code & -good;
    const from = r & -good; // d begins with INVALID
    outs.setUint32(o, ds.getUint32(from));
    outs.setUint32(o + 4, ds.getUint32(from + 4));
    outs.setUint32(o + 8, ds.getUint32(from + 8));
    o += 7 + (size - 7 & -good);
    out[o++] = 10;
  }
  return o;
}

// The file goes through one window: fresh memory costs time too.
const WINDOW = 131072;
const name = fs.readdirSync('/input')[0];
const file = fs.openSync('/input/' + name, 'r');
const to = fs.openSync('/output/' + name.slice(0, -3) + '.out', 'w');
const text = new Uint8Array(WINDOW + 1);
const answerBytes = new ArrayBuffer(WINDOW * 8 + 80);
const answers = new Uint8Array(answerBytes);
const outs = new DataView(answerBytes);
const digitBytes = new ArrayBuffer(256 + 16);
const ds = new DataView(digitBytes);
const digits = new Uint8Array(digitBytes);
for (let k = 0; k < 7; k++) digits[k] = 'INVALID'.charCodeAt(k);
digits[11] = 49;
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
  run(lines, 0, 1, answers, 0, digits, kind, plan, lead, what, next, TURNS, outs, ds); // then one line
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
    run(lines, 0, lines.length, answers, 0, digits, kind, plan, lead, what, next, 0, outs, ds);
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
  total = run(text, 0, have, answers, 0, digits, kind, plan, lead, what, next, 0, outs, ds);
  for (let done = 0; done < total;) done += fs.writeSync(to, answers, done, total - done);
  total = 0;
  fill();
}
process.reallyExit(0);
