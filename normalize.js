'use strict';
// Phone numbers to E.164, one pass over the bytes, no strings.
//
// One small loop takes a line through a table of states, up to its end, and stores the digits of
// the number in a small buffer. The prefix, the calling code, the trunk 0 and the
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

// A line runs through states: next[now + class] is 32 times the next state, plus 1 if the byte
// belongs to the number, which only a digit and a first plus do. The classes are even, and each row
// holds every entry twice, so that this 1 may stay in while the next entry is looked up.
// Classes: 0 other, 2 blank, 4 digit, 6 line feed, 8 #, 10 dot, 12-24 the letters x e t n s i o,
// 26 hyphen, slash or bracket, 28 plus.
// States: 0 the start, 1 in the number, 2-8 inside "ext" and "extension", 9 "ext", 10 a whole marker,
// 11-16 one to six digits, 17 blanks after them, 18 no extension. 19 and 20 end the line: good, INVALID.
const what = new Uint8Array(256);
what[32] = what[9] = what[13] = 2; // a CR stands only before the LF
for (let c = 48; c < 58; c++) what[c] = 4;
what[10] = 6;
what[35] = 8;
what[46] = 10;
what[45] = what[47] = what[40] = what[41] = 26;
what[43] = 28;
for (let k = 0; k < 7; k++) {
  const c = 'xetnsio'.charCodeAt(k);
  what[c] = what[c - 32] = 12 + 2 * k;
}
const next = new Uint16Array(19 * 32).fill(18 * 32);
const rules = [ // state, class, next state
  0, 2, 0, 0, 10, 0, 0, 26, 0, 1, 2, 1, 1, 10, 1, 1, 26, 1, // noise
  0, 6, 19, 1, 6, 19, 0, 8, 10, 1, 8, 10, 0, 12, 10, 1, 12, 10, 0, 14, 2, 1, 14, 2, // the end, #, x, e
  2, 12, 3, 3, 16, 9, 9, 14, 4, 4, 18, 5, 5, 20, 6, 6, 22, 7, 7, 24, 8, 8, 18, 10, // x-t, e-n-s-i-o-n
  9, 10, 10, 9, 2, 10, 10, 2, 10, 9, 4, 11, 10, 4, 11, // a dot, blanks, the first digit
  11, 4, 12, 12, 4, 13, 13, 4, 14, 14, 4, 15, 15, 4, 16, 17, 2, 17, // up to six digits, blanks
];
for (let k = 0; k < rules.length; k += 3) {
  const at = rules[k] * 32 + rules[k + 1];
  next[at] = next[at + 1] = rules[k + 2] * 32;
}
for (let state = 2; state < 19; state++) {
  const at = state * 32;
  next[at + 6] = next[at + 7] = (state > 10 && state < 18 ? 19 : 20) * 32; // the line feed
  if (state > 10 && state < 17) next[at + 2] = next[at + 3] = 17 * 32;
}
for (const at of [4, 28, 36]) next[at] = next[at + 1] = 33; // digits of the number, a first plus

// Reads the lines of a from i to end, writes their answers to out from o on, returns the new o.
// d holds INVALID at 0, a "1" at 11 and the digits of the line from 12 on; outs and ds are views of
// out and d that copy eight or four bytes at a time. (x - 1 >>> 31 is 1 when x is 0, and
// x - y >>> 31 is 1 when x is less than y.) The first idle turns of the loop do nothing: see below.
function run(a, i, end, out, o, d, plan, lead, what, next, idle, outs, ds) {
  while (i < end) {
    if (idle > 0) {
      idle--;
      continue;
    }
    let p = 12;
    let state = 0;
    do {
      const c = a[i++];
      d[p] = c; // stored always, kept if it belongs to the number
      state = next[state + what[c]];
      p += state & 1;
    } while (state < 608);
    if (state !== 608) p = 12; // no digits: INVALID
    // The number begins at q. Ten digits, no plus, the first 2 to 9: at the 1 before them.
    const first = d[12];
    const plus = (first ^ 43) - 1 >>> 31;
    const ten = (p ^ 22) - 1 >>> 31 & 49 - first >>> 31;
    const q = 12 + plus - ten + (lead[first * 100 + d[13] * 10 + d[14] - 5328 & 1023] & plus - 1);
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
  run(lines, 0, 1, answers, 0, digits, plan, lead, what, next, TURNS, outs, ds); // then one line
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
    run(lines, 0, lines.length, answers, 0, digits, plan, lead, what, next, 0, outs, ds);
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
  total = run(text, 0, have, answers, 0, digits, plan, lead, what, next, 0, outs, ds);
  for (let done = 0; done < total;) done += fs.writeSync(to, answers, done, total - done);
  total = 0;
  fill();
}
process.reallyExit(0);
