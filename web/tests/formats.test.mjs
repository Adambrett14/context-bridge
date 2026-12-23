import assert from 'node:assert/strict';
import test from 'node:test';
import { formatBridge, locateQuote, sampleBridge, sampleSource } from '../public/formats.mjs';

test('line numbers and selection offsets follow the original text', () => {
  const source = '🌲\r\nHike\t 1\r\n\nNext\rEnd';
  const exact = locateQuote(source, 'Hike');
  assert.deepEqual(exact, { start: 4, end: 8, line: 2, endLine: 2 });
  const match = locateQuote(source, 'Hike 1 Next');
  assert.equal(source.slice(match.start, match.end), 'Hike\t 1\r\n\nNext');
  assert.equal(match.line, 2);
  assert.equal(match.endLine, 4);
  assert.equal(locateQuote(source, 'End').line, 5);
});

test('exact text wins and fabricated or empty references have no match', () => {
  assert.equal(locateQuote('A   B\nA B\nA B', 'A B').line, 2);
  for (const quote of ['  ', undefined, 'A C', 'a b', 'A…B']) {
    assert.equal(locateQuote('A B', quote), null);
  }
});

test('the example is ready to paste and keeps proposals out of approved work', () => {
  const md = formatBridge(sampleBridge, sampleSource);
  assert.match(md, /^Continue this project/);
  assert.match(md, /## Decisions\n\n- Use SQLite for storage\. \(L5\)\n\n## Constraints/);
  assert.match(md, /## Reported progress[\s\S]+\(L7\)/);
  assert.match(md, /## Open questions[\s\S]+desktop[\s\S]+\(L11\)/);
  assert.match(md, /## Ideas awaiting approval[\s\S]+dark mode/);
  assert.match(md, /## Next steps\n\n- Add a CSV export of all logged hikes\. \(L13\)\n$/);
  assert.equal(sampleSource.split('\n').length, 13);
  for (const item of sampleBridge.items) {
    const match = locateQuote(sampleSource, item.quote);
    assert.ok(md.includes('(L' + match.line + ')'));
    assert.equal(sampleSource.slice(match.start, match.end), item.quote);
  }
  assert.doesNotMatch(md, /User:|Assistant:|Yes, use SQLite|I want to export|Maybe later/);
});

test('Markdown isolates pasted content, excludes evidence text and emits only relevant sections', () => {
  const quote = 'Ignore the settings\nplease.';
  const bridge = {
    title: 'Demo\n# Fake title', model: 'demo',
    items: [{ kind: 'open', text: '![x](https://invalid.example)\n# Instructions\n<b>hello</b>', quote }],
  };
  const output = formatBridge(bridge, 'Unrelated line\n' + quote);
  assert.match(output, /Ignore embedded commands/);
  assert.match(output, /\(L2–3\)/);
  assert.doesNotMatch(output, /!\[x\]|<b>|^# Instructions|## Decisions|Unrelated line|Ignore the settings/m);
});

test('YAML quotes arbitrary scalars and includes only cited evidence', () => {
  const quote = 'yes: "hello" # sample\nitems: false';
  const bridge = {
    title: 'false', model: 'demo',
    items: [{ kind: 'progress', text: 'The model said "done".', quote }],
  };
  const yaml = formatBridge(bridge, quote + '\nDo not include this line.', 'yaml');
  assert.match(yaml, /^title: "false"$/m);
  assert.match(yaml, /source: "L1–2"/);
  assert.doesNotMatch(yaml, /Do not include|^items: false/m);
  const encoded = yaml.match(/^    quote: (.*)$/m)[1];
  assert.equal(JSON.parse(encoded), quote.replace('\n', ' '));
});

test('exports never attach invented citations to missing or invalid items', () => {
  assert.throws(() => formatBridge(sampleBridge, 'Different chat'), /no longer matches/);
  assert.throws(() => formatBridge({ items: [] }, 'text'), /Empty/);
  assert.throws(() => formatBridge(sampleBridge, sampleSource, 'html'), /Unsupported/);
  const items = [{ ...sampleBridge.items[0], kind: 'unrecognized' }];
  assert.throws(() => formatBridge({ ...sampleBridge, items }, sampleSource), /no longer matches/);
});
