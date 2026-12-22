# plus-first

[![make.fun · u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984](https://make.fun/badge/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984/ST221/plus-first/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984/ST221/plus-first/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984)

Turns messy phone numbers into E.164, one a line, or says INVALID. Node.js 22, no dependencies.

## Input and output

`node main.ts` reads the one file `/input/<id>.in` and writes `/output/<id>.out`, one line for each
input line. The bounty's rules define the 46 calling codes, their trunk prefixes and their lengths.

    (415) 555-2671ext12     +14155552671
    0044 20 7946 0958       +442079460958
    +49 (0)30 1234567       +49301234567
    555-0199                INVALID

## How it works

- **One pass over the bytes, no strings.** The digits of a line go to a small buffer.
- **No branch between digits and noise.** Every character is stored; the write position then moves
  on by 1 for a digit and by 0 for a blank, bracket, dot, slash or hyphen. Phone numbers mix the two
  at random, so a branch there would be mispredicted all the time.
- **One decision a line.** A table by the first three digits says what to drop (00, 011); a second
  one gives the size of the calling code, its trunk prefix, the allowed lengths and the lowest first
  digit, packed into one integer. Arithmetic on these ends
  in 1 for good or 0 for INVALID. The word INVALID stands ready before the digits, and that number
  only decides where the copy starts and how far the output moves on: no branch there either.
- **A state table for extensions.** From the first letter or # on, a line runs through 18 states
  that accept x, ext, ext., extension or #, blanks, one to six digits, blanks.
- **Small and early compiled.** A run lasts a few milliseconds, so V8's own work counts. V8 compiles a
  loop once it has gone round often enough, so a few made-up lines show it every path and idle turns
  do the rest; none of the file is scanned in slow code. The program then leaves the CPU to the
  compiler until the idle turns get fast. That changes the time only, never the answers.
- `main.ts` is one line, because Node strips types at every start.
