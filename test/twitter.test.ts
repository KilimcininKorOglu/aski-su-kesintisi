import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SECRETS, callsNamed, createBot, page } from './helpers/bot';

// Source: AGENTS.md: API errors are logged with response.data and the HTTP status.
// data/run.log is public, so it must hold no credential.
test('a refused ct0 request logs status and body, but no credential', async t => {
  const { log } = await createBot(t, page()).run(['--once'], {
    env: SECRETS,
    scenario: { ct0: '403' }
  });

  assert.match(log, /HTTP status: 403/);
  assert.match(log, /You are not subscribed to this API\./);
  for (const secret of Object.values(SECRETS)) assert.ok(!log.includes(secret));
});

// Source: README, "Retry Mekanizması": ct0 is renewed on every 10th attempt.
test('a failing tweet is retried and the 10th attempt uses a new ct0', async t => {
  const run = await createBot(t, page({})).run(['--once'], {
    env: SECRETS,
    scenario: { tweets: ['http-error', 'no-id', ...Array(7).fill('rejected'), 'ok'] }
  });

  const tokens = callsNamed(run, 'createTweet').map(call => call.ct0);
  assert.deepEqual(tokens, [...Array(9).fill('ct0-1'), 'ct0-2']);
  assert.equal(run.stored.length, 1);
});

// Source: README: MAX_TWEET_RETRIES bounds the attempts, and only a posted outage is stored.
test('an outage whose tweet fails is not stored, the posted one is', async t => {
  const run = await createBot(t, page({ ilce: 'MAMAK' }, { ilce: 'ÇANKAYA' })).run(['--once'], {
    env: { ...SECRETS, MAX_TWEET_RETRIES: '3' },
    scenario: { tweets: ['rejected', 'rejected', 'rejected', 'ok'] }
  });

  assert.equal(callsNamed(run, 'createTweet').length, 4);
  assert.deepEqual(run.stored.map(k => k.ilce), ['ÇANKAYA']);
});
