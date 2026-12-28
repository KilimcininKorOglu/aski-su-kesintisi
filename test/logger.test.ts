import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createBot, page } from './helpers/bot';

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

// Source: README, "Loglama": records older than 7 days are deleted at each start.
test('retention deletes an old record together with its stack trace', async t => {
  const bot = createBot(t, page());
  fs.writeFileSync(path.join(bot.dir, 'data', 'run.log'), [
    '    at orphan (left behind by an earlier cleanup)',
    `[${daysAgo(8)}] [ERROR] old failure`,
    '  Error: old detail',
    '    at oldFrame',
    `[${daysAgo(6)}] [ERROR] recent failure`,
    '  Error: recent detail',
    '    at recentFrame',
    ''
  ].join('\n'));

  const { log } = await bot.run(['--once', '--dry']);

  assert.doesNotMatch(log, /orphan|old failure|old detail|oldFrame/);
  assert.match(log, /recent failure\n {2}Error: recent detail\n {4}at recentFrame\n\[/);
  assert.deepEqual(fs.readdirSync(path.join(bot.dir, 'data')), ['run.log']);
});
