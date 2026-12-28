import assert from 'node:assert/strict';
import { TestContext, test } from 'node:test';
import { BotRun, SECRETS, callsNamed, createBot, page } from './helpers/bot';

const LONG_PLACES = Array(20).fill('Demetevler Mahallesi').join(', ');
const TOO_LONG = 'x'.repeat(281);

function runWithGemini(t: TestContext, results: string[]): Promise<BotRun> {
  return createBot(t, page({ etkilenenYerler: LONG_PLACES })).run(['--once'], {
    ...SECRETS,
    GEMINI_API_KEY: 'fake',
    FAKE_GEMINI: JSON.stringify(results)
  });
}

// Source for all cases: README, "Tweet Kısaltma".
test('phase one shortens only the places and keeps the template', async t => {
  const run = await runWithGemini(t, ['error-503', 'Demetevler vb.']);

  assert.equal(callsNamed(run, 'gemini').length, 2);
  const tweet = callsNamed(run, 'createTweet')[0].text ?? '';
  assert.match(tweet, /^⚠️ YENİMAHALLE[^]*\n📍 Demetevler vb\.\n\n#AnkaraSuKesintisi #ASKİ #Yenimahalle$/);
});

test('phase two shortens the whole tweet when phase one is still too long', async t => {
  const run = await runWithGemini(t, [TOO_LONG, TOO_LONG, '', 'kısa tweet']);

  assert.equal(callsNamed(run, 'gemini').length, 4);
  assert.equal(callsNamed(run, 'createTweet')[0].text, 'kısa tweet');
});

test('the original text is posted after 10 failed attempts in each phase', async t => {
  const run = await runWithGemini(t, ['error-503']);

  assert.equal(callsNamed(run, 'gemini').length, 20);
  assert.ok(callsNamed(run, 'createTweet')[0].text?.includes(LONG_PLACES));
});
