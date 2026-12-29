import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const main = fileURLToPath(new URL('./main.ts', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'last-line-deduper-'));
const input = join(dir, 'input file');
const output = join(dir, 'actual');

function random(seed) {
  return n => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
}

function run(program, destination) {
  const fd = openSync(destination, 'w');
  try {
    execFileSync(process.execPath, [program, input], { stdio: ['ignore', fd, 'inherit'] });
  } finally {
    closeSync(fd);
  }
}

function test() {
  let passed = 0;
  let failed = 0;
  function check(name, source, expected) {
    try {
      writeFileSync(input, source);
      run(main, output);
      const actual = readFileSync(output);
      const want = typeof expected === 'string' ? Buffer.from(expected) : expected;
      if (!actual.equals(want)) {
        let i = 0;
        while (i < Math.min(actual.length, want.length) && actual[i] === want[i]) ++i;
        throw new Error(`byte ${i}: expected ${want[i] ?? 'EOF'}, got ${actual[i] ?? 'EOF'}`);
      }
      ++passed;
    } catch (err) {
      ++failed;
      console.error(`FAIL ${name}: ${err.message}`);
    }
  }

  check('no duplicates', 'a\nb\nc\n', 'a\nb\nc\n');
  check('all duplicates', 'same\nsame\nsame\n', 'same\n');
  check('last occurrence order', 'a\nb\na\nc\nb\nd\nc\n', 'a\nb\nd\nc\n');
  check('blank lines', '\nx\n\ny\nx\n\n', 'y\nx\n\n');
  check('only blank lines', '\n\n\n', '\n');
  check('empty', '', '');
  check('one line', 'one\n', 'one\n');
  check('Unicode', '🐍\né\n猫\ne\u0301\n🐍\n猫\n', 'é\ne\u0301\n🐍\n猫\n');
  check('BOM, CR and whitespace', '\ufeffa\na\r\na\na \na\r\n', '\ufeffa\na\na \na\r\n');
  check('hash collision', '\0\x01\n\0\n\0\x01\n', '\0\n\0\x01\n');

  const pick = random(12345);
  const chars = [' ', '\t', '\r', '\0', '\v', 'a', 'Z', '1', 'é', '🔥', '漢', '\u0301'];
  const pool = Array.from({ length: 350 }, () =>
    Array.from({ length: pick(65) }, () => chars[pick(chars.length)]).join(''));
  const lines = Array.from({ length: 5000 }, () => pool[pick(pool.length)]);
  const kept = lines.filter((line, i) => lines.lastIndexOf(line) === i);
  check('randomized reference', lines.join('\n') + '\n', kept.join('\n') + '\n');

  const many = Array.from({ length: 50000 }, (_, i) => i.toString(36) + '\n').join('');
  check('table growth', many + many, many);
  // Force a resize in the second block and then look up lines from both blocks.
  const prefix = Array.from({ length: 380000 }, (_, i) => i + '\n').join('');
  const wide = 'x'.repeat(128 * 1024) + '\n';
  check('across blocks', 'left\nright\n379999\n' + prefix + wide.repeat(260) + 'right\n',
    'left\n' + prefix + wide + 'right\n');
  const huge = Buffer.alloc(32 * 1024 * 1024 + 9, 97);
  huge[huge.length - 1] = 10;
  check('larger than one block', huge, huge);

  console.log(`${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

// Give the baseline the same .ts entry point overhead as the submission.
function orderedMap() {
  const fs = require('node:fs');
  const text = fs.readFileSync(process.argv[2], 'latin1');
  const seen = new Map();
  for (let i = 0; i < text.length;) {
    const end = text.indexOf('\n', i) + 1;
    const line = text.slice(i, end);
    seen.delete(line);
    seen.set(line, true);
    i = end;
  }
  fs.writeFileSync(1, Array.from(seen.keys()).join(''), 'latin1');
}

function benchmark(quick) {
  const baseline = join(dir, 'map.ts');
  writeFileSync(baseline, `(${orderedMap.toString()})();\n`);
  const pick = random(42);
  const count = quick ? 200000 : 1000000;
  const words = ['alpha', 'café', '東京', 'blue', 'violet', 'stone', 'oak', 'star'];
  const keys = Array.from({ length: count / 5 }, (_, i) => `record/${i}/${words[i % words.length]}\n`);
  const fd = openSync(input, 'w');
  try {
    for (let batch = 0; batch < count / 10000; batch++) {
      const lines = Array.from({ length: 10000 }, () => keys[pick(keys.length)]);
      writeFileSync(fd, lines.join(''));
    }
  } finally {
    closeSync(fd);
  }

  const candidates = [['Map delete+set', baseline, []], ['Reverse scan', main, []]];
  run(baseline, output);
  const reference = readFileSync(output);
  run(main, output);
  assert.ok(reference.equals(readFileSync(output)), 'benchmark outputs differ');
  console.log(`Node ${process.version}, ${count.toLocaleString('en-US')} lines, ${keys.length.toLocaleString('en-US')} possible keys, identical output`);
  for (let round = 0; round < 5; round++) {
    const order = round % 2 ? [candidates[1], candidates[0]] : candidates;
    for (const [, program, times] of order) {
      const start = process.hrtime.bigint();
      execFileSync(process.execPath, [program, input], { stdio: ['ignore', 'ignore', 'inherit'] });
      times.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
  }
  for (const [name, , times] of candidates) {
    times.sort((a, b) => a - b);
    console.log(`${name} median of 5: ${times[2].toFixed(1)} ms`);
  }
}

try {
  if (process.argv[2] === '--bench') benchmark(process.argv[3] === '--quick');
  else test();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
