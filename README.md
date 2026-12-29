# Last Line Deduper

[![make.fun](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/mingyi0724/last-line-deduper/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/mingyi0724/last-line-deduper/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Keep the last copy of each line, in the order those copies appear. The program uses plain JavaScript and the Node.js 22 standard library.

## Usage

```sh
node main.ts input.txt > output.txt
node test.mjs
node test.mjs --bench --quick
node test.mjs --bench
```

Use a separate output file. The input must be empty or end in LF. Blank lines count, and all bytes before each LF are significant, including spaces and carriage returns.

## Approach

The scanner reads backward in 32 MiB blocks, expanding the window for longer lines. It finds line breaks and hashes four bytes at a time. A typed-array hash table tracks retained lines, and every hash match gets a byte comparison. The scanner packs retained lines into the end of each block and writes the blocks in input order.

The benchmark checks identical output against an ordered Map on one million seeded lines, or 200,000 with `--quick`. It reports the median of five runs per program, including process startup, file reads, and writes to the null device.
