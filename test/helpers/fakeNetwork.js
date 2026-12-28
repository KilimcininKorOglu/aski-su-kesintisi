// Preloaded with `node -r` before the bot, so no test ever reaches a real service.
// The working directory holds the scenario, the ASKİ page and the list of recorded calls.
const fs = require('fs');
const axios = require('axios');
const gemini = require('@google/generative-ai');

const scenario = JSON.parse(fs.readFileSync('scenario.json', 'utf-8'));
const tweetResults = scenario.tweets ?? ['ok'];
const geminiResults = scenario.gemini ?? [];
let tweetCount = 0;
let geminiCount = 0;
let ct0Count = 0;

function record(call) {
  fs.appendFileSync('calls.jsonl', JSON.stringify(call) + '\n');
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

function answerTweet(url, result) {
  if (result === 'http-error') throw httpError(url, 500, { message: 'upstream down' });
  if (result === 'rejected') return { data: { code: 0, msg: 'FAILED' } };
  if (result === 'no-id') return { data: { code: 1, msg: 'SUCCESS', data: {} } };
  const tweet = { create_tweet: { tweet_results: { result: { rest_id: `tweet-${tweetCount}` } } } };
  return { data: { code: 1, msg: 'SUCCESS', data: { data: tweet } } };
}

axios.get = async (url) => {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'www.aski.gov.tr') {
    record({ name: 'aski' });
    if (scenario.aski === 'timeout') throw new Error('timeout of 30000ms exceeded');
    return { data: fs.readFileSync('page.html', 'utf-8') };
  }

  record({
    name: pathname.split('/').pop(),
    text: searchParams.get('text'),
    ct0: searchParams.get('ct0'),
  });
  return answerTweet(url, pick(tweetResults, tweetCount++));
};

axios.post = async (url) => {
  record({ name: 'getCt0' });
  if (scenario.ct0 === '403') {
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
