// Preloaded with `node -r` before the bot, so no test ever reaches a real service.
// The scenario comes from FAKE_* variables and every call is appended to FAKE_CALLS_FILE.
const fs = require('fs');
const axios = require('axios');
const gemini = require('@google/generative-ai');

const tweetResults = JSON.parse(process.env.FAKE_TWEETS || '["ok"]');
const geminiResults = JSON.parse(process.env.FAKE_GEMINI || '[]');
let tweetCount = 0;
let geminiCount = 0;

function record(call) {
  fs.appendFileSync(process.env.FAKE_CALLS_FILE, JSON.stringify(call) + '\n');
}

/** Returns the scripted result of a call; the last one repeats. */
function pick(results, index) {
  return results[Math.min(index, results.length - 1)];
}

/** Builds an error that carries the request URL with its credentials, as axios does. */
function httpError(url, status, data) {
  const err = new Error(`Request failed with status code ${status}`);
  err.config = { url };
  err.response = { status, data, config: { url } };
  return err;
}

axios.get = async (url) => {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'www.aski.gov.tr') {
    record({ name: 'aski' });
    if (process.env.FAKE_ASKI === 'timeout') throw new Error('timeout of 30000ms exceeded');
    return { data: fs.readFileSync(process.env.FAKE_HTML_FILE, 'utf-8') };
  }

  const text = searchParams.get('text');
  record({ name: pathname.split('/').pop(), text, ct0: searchParams.get('ct0') });
  const result = pick(tweetResults, tweetCount++);
  if (result === 'http-error') throw httpError(url, 500, { message: 'upstream down' });
  if (result === 'rejected') return { data: { code: 0, msg: 'FAILED' } };
  if (result === 'no-id') return { data: { code: 1, msg: 'SUCCESS', data: {} } };
  const tweet = { create_tweet: { tweet_results: { result: { rest_id: `tweet-${tweetCount}` } } } };
  return { data: { code: 1, msg: 'SUCCESS', data: { data: tweet } } };
};

let ct0Count = 0;
axios.post = async (url) => {
  record({ name: 'getCt0' });
  if (process.env.FAKE_CT0 === '403') {
    throw httpError(url, 403, { message: 'You are not subscribed to this API.' });
  }
  return { data: { code: 1, msg: 'SUCCESS', data: `ct0-${++ct0Count}` } };
};

gemini.GoogleGenerativeAI.prototype.getGenerativeModel = () => ({
  generateContent: async (prompt) => {
    record({ name: 'gemini', text: prompt });
    const result = pick(geminiResults, geminiCount++);
    if (result === 'error-503') throw Object.assign(new Error('overloaded'), { status: 503 });
    return { response: { text: () => result } };
  },
});
