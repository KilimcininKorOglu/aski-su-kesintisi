import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SECRETS, createBot, page } from './helpers/bot';

// Source: README, "Kullanım": a dry run tests the bot without posting a tweet.
for (const args of [['--once', '--dry'], ['--dry']]) {
  test(`${args.join(' ')} never calls Twitter, even with credentials`, async t => {
    const bot = createBot(t, page({}));

    const run = await bot.run(args, { env: SECRETS, stopAfter: 3 });

    assert.deepEqual([...new Set(run.calls.map(call => call.name))], ['aski']);
    assert.match(run.output, /\[DRY RUN\]/);
    assert.deepEqual(run.stored, []);
  });
}
