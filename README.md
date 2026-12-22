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

- **One pass over the bytes, no strings.** Each digit is copied to the place it will have in the
  answer. A number written with a + and no trunk 0 is finished when its line ends.
- **No branch between digits and noise.** Every character is stored; the write position then moves
  on by 1 for a digit and by 0 for a blank, bracket, dot, slash or hyphen. Phone numbers mix the two
  at random, so a branch there would be mispredicted all the time.
- **A table for calling codes.** The first three digits give the size of the code, its trunk prefix,
  the allowed lengths and the lowest first digit, packed into one integer.
- **A state table for extensions.** From the first letter or # on, a line runs through 18 states
  that accept x, ext, ext., extension or #, blanks, one to six digits, blanks.
- **Small and early compiled.** A run lasts a few milliseconds, so V8's own work counts. A few short
  calls get the loop compiled early, and the program leaves the CPU to the compiler until the fast
  code is in place, in place of scanning on in slow code. That changes the time only, never the answers.
- `main.ts` is one line, because Node strips types at every start.
