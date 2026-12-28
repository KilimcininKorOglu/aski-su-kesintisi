import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RunOptions, SECRETS, callsNamed, createBot, page } from './helpers/bot';

interface Failure {
  reason: string;
  options: RunOptions;
  stored: string[];
}

// Source: the reported defect: a run that did not do its job must not look successful.
const failures: Failure[] = [
  { reason: 'the ASKİ page cannot be fetched', options: { env: SECRETS, scenario: { aski: 'timeout' } }, stored: [] },
  { reason: 'the ct0 token is refused', options: { env: SECRETS, scenario: { ct0: '403' } }, stored: [] },
  { reason: 'the Twitter credentials are missing', options: {}, stored: [] },
  {
    reason: 'a tweet fails',
    options: {
      env: { ...SECRETS, MAX_TWEET_RETRIES: '2' },
      scenario: { tweets: ['ok', 'rejected'] }
    },
    stored: ['YENİMAHALLE']
  }
];

for (const { reason, options, stored } of failures) {
  test(`--once exits with 1 when ${reason}`, async t => {
    const run = await createBot(t, page({}, { ilce: 'MAMAK' })).run(['--once'], options);
    assert.equal(run.exitCode, 1);
    assert.deepEqual(run.stored.map(k => k.ilce), stored);
  });
}

test('--once exits with 0 when every new outage is tweeted, and when there is none', async t => {
  const bot = createBot(t, page({}));
  assert.equal((await bot.run(['--once'], { env: SECRETS })).exitCode, 0);

  const second = await bot.run(['--once'], { env: SECRETS });
  assert.equal(second.exitCode, 0);
  assert.equal(callsNamed(second, 'createTweet').length, 0);
});

test('a dry run without credentials exits with 0', async t => {
  const run = await createBot(t, page({})).run(['--once', '--dry']);
  assert.equal(run.exitCode, 0);
});

test('periodic mode survives a failed check', async t => {
  const run = await createBot(t, page()).run([], {
    env: SECRETS,
    scenario: { aski: 'timeout' },
    stopAfter: 3
  });
  assert.ok(callsNamed(run, 'aski').length >= 2);
});
