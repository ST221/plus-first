'use strict';
// Phone numbers to E.164, one pass over the bytes, no strings.
//
// One small loop takes a line through a table of states, two bytes a step, up to its end, and stores
// the digits of the number in a small buffer. The prefix, the calling code, the trunk 0 and the
// length are then worked out by arithmetic and tables, so that a line takes one hard-to-predict
// branch, its end, in place of ten. INVALID stands before the digits in the buffer, so that good
// and bad lines are answered by the same copy.
const fs = require('fs');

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
const plan = new Int32Array(2048);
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
plan.fill(200, 1024, 1124);
plan.fill(2, 1024, 1034);
plan[1035] = 3;

// A line runs through states, two bytes a step. The bytes have classes: 0 other, 1 blank, 2 digit,
// 3 line feed, 4 #, 5 dot, 6-12 the letters x e t n s i o, 13 hyphen, slash or bracket, 14 plus.
// States: 0 the start, 1 in the number, 2-8 inside "ext" and "extension", 9 "ext", 10 a whole marker,
// 11-16 one to six digits, 17 blanks after them, 18 no extension. 19 and 20 end the line: good, INVALID.
// two[256 * state + 16 * class + class] is 256 times the next state, plus 8 if the line ended with
// the first byte, plus 2 times the count of bytes that belong to the number, plus 1 if the first does.
const what = new Uint8Array(512);
what[32] = what[9] = what[13] = 1; // a CR stands only before the LF
what.fill(2, 48, 58);
what[10] = 3;
what[35] = 4;
what[46] = 5;
what[45] = what[47] = what[40] = what[41] = 13;
what[43] = 14;
for (let k = 0; k < 7; k++) {
  const c = 'xetnsio'.charCodeAt(k);
  what[c] = what[c - 32] = 6 + k;
}
for (let c = 9; c < 128; c++) what[c + 256] = what[c] * 16; // for the first byte

const rules = [ // state, class, next state
  0, 1, 0, 0, 5, 0, 0, 13, 0, 1, 1, 1, 1, 5, 1, 1, 13, 1, // noise
  0, 3, 19, 1, 3, 19, 0, 4, 10, 1, 4, 10, 0, 6, 10, 1, 6, 10, 0, 7, 2, 1, 7, 2, // the end, #, x, e
  2, 6, 3, 3, 8, 9, 9, 7, 4, 4, 9, 5, 5, 10, 6, 6, 11, 7, 7, 12, 8, 8, 9, 10, // x-t, e-n-s-i-o-n
  9, 5, 10, 9, 1, 10, 10, 1, 10, 9, 2, 11, 10, 2, 11, // a dot, blanks, the first digit
  11, 2, 12, 12, 2, 13, 13, 2, 14, 14, 2, 15, 15, 2, 16, 17, 1, 17, // up to six digits, blanks
];
// The steps by one byte stand behind the table, 16 a state, and then those after a first byte that
// counts, which always leads to state 1.
const ONE = 19 * 256;
const COUNTED = ONE + 19 * 16;
const two = new Uint16Array(COUNTED + 16);
two.fill(18 * 256, ONE);
for (let state = 2; state < 19; state++) {
  two[ONE + state * 16 + 3] = (state > 10 && state < 18 ? 19 : 20) * 256; // the line feed
  if (state > 10 && state < 17) two[ONE + state * 16 + 1] = 17 * 256;
}
for (let k = 0; k < rules.length; k += 3) two[ONE + rules[k] * 16 + rules[k + 1]] = rules[k + 2] * 256;
two[ONE + 2] = two[ONE + 14] = two[ONE + 18] = 256 + 2; // digits of the number, a first plus
for (let k = 0; k < 16; k++) two[COUNTED + k] = two[ONE + 16 + k] + 3;
// Most first bytes lead to state 18: copy its row everywhere, then set the others.
two.copyWithin(0, ONE + 18 * 16, COUNTED);
for (let k = 16; k < ONE; k *= 2) two.copyWithin(k, 0, Math.min(k, ONE - k));
for (let k = 0; k < 19 * 16; k++) {
  const to = two[ONE + k];
  if (to === 18 * 256) continue;
  const row = to & 2 ? COUNTED : ONE + (to >> 4);
  if (to < ONE) two.copyWithin(k * 16, row, row + 16);
  else two.fill(to + 8, k * 16, k * 16 + 16);
}

// Reads the lines of a from i to end, writes their answers to outs from o on, returns the new o.
// d holds INVALID at 0, a "1" at 11 and the digits of the line from 12 on; outs and ds are views
// that copy eight or four bytes at a time. (x - 1 >>> 31 is 1 when x is 0, and
// x - y >>> 31 is 1 when x is less than y.) The first idle turns of the loop do nothing: see below.
function run(a, i, end, o, d, plan, what, two, idle, outs, ds) {
  while (i < end) {
    if (idle > 0) {
      idle--;
      continue;
    }
    let p = 12;
    let state = 0;
    do {
      const c = a[i];
      const e = a[i + 1];
      i += 2;
      state = two[(state & 0xff00) + (what[c + 256] + what[e])];
      d[p] = c; // stored always, kept if it belongs to the number
      d[p + (state & 1)] = e;
      p += state >> 1 & 3;
    } while (state < 4864);
    i -= state >> 3 & 1; // the line ended with the first of the two
    if (state > 5119) p = 12; // no digits: INVALID
    // The number begins at q. Ten digits, no plus, the first 2 to 9: at the 1 before them.
    const first = d[12];
    const plus = (first ^ 43) - 1 >>> 31;
    const ten = (p ^ 22) - 1 >>> 31 & 49 - first >>> 31;
    const q = 12 + plus - ten + (plan[1024 + (first * 100 + d[13] * 10 + d[14] - 5328 & 1023)] & plus - 1);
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
    outs.setFloat64(o, ds.getFloat64(from)); // eight bytes, then three
    outs.setUint32(o + 8, ds.getUint32(from + 8));
    o += 7 + (size - 7 & -good);
    outs.setUint8(o++, 10);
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
  run(lines, 0, 1, 0, digits, plan, what, two, TURNS, outs, ds); // then one line
  const [seconds, rest] = process.hrtime(from);
  return seconds * 1e9 + rest;
}

function warmUp() {
  const lines = new Uint8Array(sample.length + 1); // run() may look one byte past the end
  lines.set(sample);
  let slow = 1e9; // the least time in slow code: one reading alone may be far too long
  for (let k = 0; k < 4; k++) {
    const time = idleTurns(lines);
    if (k === 3 && time * 2 < slow) return; // compiled already: this thread was held up
    slow = Math.min(slow, time);
    // Not the first time only: V8 starts to note what it sees after a call or two.
    run(lines, 0, sample.length, 0, digits, plan, what, two, 0, outs, ds);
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
  total = run(text, 0, have, 0, digits, plan, what, two, 0, outs, ds);
  for (let done = 0; done < total;) done += fs.writeSync(to, answers, done, total - done);
  total = 0;
  fill();
}
process.reallyExit(0);
