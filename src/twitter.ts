import axios from 'axios';
import { Kesinti } from './types';
import { shortenTweet, TweetData } from './gemini';
import { log, warn, error as logError, success } from './logger';

interface TwitterConfig {
  rapidApiKey: string;
  rapidApiHost: string;
  authToken: string;
  apiKey: string;
  ct0: string | null;
}

let twitterConfig: TwitterConfig | null = null;

/**
 * Logs a failed API call. The error object itself stays out of the log, because its
 * request URL holds the credentials and data/run.log is public.
 */
function logApiError(message: string, err: any): void {
  logError(message);
  if (err.response) {
    log('API hata yanıtı: ' + JSON.stringify(err.response.data, null, 2));
    log('HTTP status: ' + err.response.status);
  } else {
    logError('Hata:', err.message);
  }
}

async function getCt0Token(): Promise<string | null> {
  if (!twitterConfig) return null;

  const params = new URLSearchParams({
    auth_token: twitterConfig.authToken,
    apiKey: twitterConfig.apiKey,
    resFormat: 'json'
  });

  try {
    const response = await axios.post(
      `https://${twitterConfig.rapidApiHost}/base/apitools/getCt0?${params.toString()}`,
      {},
      {
        headers: {
          'x-rapidapi-key': twitterConfig.rapidApiKey,
          'x-rapidapi-host': twitterConfig.rapidApiHost,
          'Content-Type': 'application/json'
        },
        timeout: 30000
      }
    );

    if (response.data.code === 1 && response.data.msg === 'SUCCESS') {
      return response.data.data;
    } else {
      logError('ct0 token alınamadı:', response.data.msg);
      return null;
    }
  } catch (err) {
    logApiError('getCt0 API hatası', err);
    return null;
  }
}

export async function initTwitterClient(): Promise<boolean> {
  const rapidApiKey = process.env.RAPIDAPI_KEY;
  const rapidApiHost = process.env.RAPIDAPI_HOST || 'twitter-api-v1-1-enterprise.p.rapidapi.com';
  const authToken = process.env.TWITTER_AUTH_TOKEN;
  const apiKey = process.env.TWITTER_API_KEY;

  if (!rapidApiKey || !authToken || !apiKey) {
    warn('Twitter API anahtarları eksik. Tweet atılmayacak.');
    return false;
  }

  twitterConfig = {
    rapidApiKey,
    rapidApiHost,
    authToken,
    apiKey,
    ct0: null
  };

  // ct0 token'ı dinamik olarak al
  const ct0 = await getCt0Token();
  if (!ct0) {
    logError('ct0 token alınamadı. Tweet atılmayacak.');
    twitterConfig = null;
    return false;
  }

  twitterConfig.ct0 = ct0;
  log('Twitter API başarıyla yapılandırıldı.');
  return true;
}

function formatIlceHashtag(ilce: string): string {
  return ilce
    .replace(/İ/g, 'i')
    .replace(/Ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/Ş/g, 's')
    .replace(/Ö/g, 'o')
    .replace(/Ç/g, 'c')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/^./, c => c.toUpperCase());
}

export function formatMainTweet(kesinti: Kesinti): string {
  const emoji = kesinti.kesintiTuru === 'Planlı Kesinti' ? '🔧' : '⚠️';
  const ilceHashtag = formatIlceHashtag(kesinti.ilce);

  return `${emoji} ${kesinti.ilce} - ${kesinti.kesintiTuru}

📅 ${kesinti.arizaTarihi} - ${kesinti.tamirTarihi}
📍 ${kesinti.etkilenenYerler}

#AnkaraSuKesintisi #ASKİ #${ilceHashtag}`;
}

export function getTweetData(kesinti: Kesinti): TweetData {
  const emoji = kesinti.kesintiTuru === 'Planlı Kesinti' ? '🔧' : '⚠️';
  const ilceHashtag = formatIlceHashtag(kesinti.ilce);

  return {
    emoji,
    ilce: kesinti.ilce,
    kesintiTuru: kesinti.kesintiTuru,
    tarih: `${kesinti.arizaTarihi} - ${kesinti.tamirTarihi}`,
    etkilenenYerler: kesinti.etkilenenYerler,
    hashtags: `#AnkaraSuKesintisi #ASKİ #${ilceHashtag}`
  };
}

export function formatReplyTweet(kesinti: Kesinti): string {
  return `📋 Kesinti Açıklaması:

${kesinti.detay}`;
}

export function formatTweet(kesinti: Kesinti): string {
  return formatMainTweet(kesinti);
}

const MAX_RETRIES = parseInt(process.env.MAX_TWEET_RETRIES || '100', 10);
const RETRY_DELAY_MS = parseInt(process.env.TWEET_RETRY_DELAY_MS || '5000', 10);

async function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

interface TweetCall<T> {
  endpoint: string;
  params: Record<string, string>;
  /** Logged when the API answers without success. */
  failureMessage: string;
  /** Logged when the request itself fails. */
  errorMessage: string;
  /** Reads the result of a successful answer; null counts as a failed attempt. */
  readResult: (data: any) => T | null;
}

/** Calls the API until it succeeds, at most MAX_RETRIES times. */
async function callWithRetry<T>(call: TweetCall<T>): Promise<T | null> {
  if (!twitterConfig || !twitterConfig.ct0) return null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    if (attempt % 10 === 0) await refreshCt0(twitterConfig);

    const result = await attemptCall(twitterConfig, call, `(deneme ${attempt}/${MAX_RETRIES})`);
    if (result !== null) return result;

    if (attempt < MAX_RETRIES) {
      log(`${RETRY_DELAY_MS / 1000} saniye sonra tekrar denenecek...`);
      await delay(RETRY_DELAY_MS);
    }
  }

  return null;
}

async function refreshCt0(config: TwitterConfig): Promise<void> {
  log('ct0 token yenileniyor...');
  const newCt0 = await getCt0Token();
  if (newCt0) config.ct0 = newCt0;
}

async function attemptCall<T>(
  config: TwitterConfig,
  call: TweetCall<T>,
  attemptLabel: string
): Promise<T | null> {
  const params = new URLSearchParams({
    auth_token: config.authToken,
    ct0: config.ct0!,
    apiKey: config.apiKey,
    resFormat: 'json',
    medias: '[]',
    ...call.params
  });

  try {
    const response = await axios.get(
      `https://${config.rapidApiHost}/base/apitools/${call.endpoint}?${params.toString()}`,
      {
        headers: {
          'x-rapidapi-key': config.rapidApiKey,
          'x-rapidapi-host': config.rapidApiHost
        },
        timeout: 30000
      }
    );

    const isSuccess = response.data.code === 1 && response.data.msg === 'SUCCESS';
    const result = isSuccess ? call.readResult(response.data) : null;
    if (result === null) {
      logError(`${isSuccess ? 'Tweet ID alınamadı' : call.failureMessage} ${attemptLabel}`);
      log('API yanıtı: ' + JSON.stringify(response.data, null, 2));
    }
    return result;
  } catch (err) {
    logApiError(`${call.errorMessage} ${attemptLabel}`, err);
    return null;
  }
}

async function createTweet(text: string): Promise<string | null> {
  return callWithRetry({
    endpoint: 'createTweet',
    params: { text },
    failureMessage: 'Tweet oluşturulamadı',
    errorMessage: 'Tweet API hatası',
    readResult: data => data.data?.data?.create_tweet?.tweet_results?.result?.rest_id || null
  });
}

async function replyToTweet(text: string, tweetId: string): Promise<boolean> {
  const isPosted = await callWithRetry({
    endpoint: 'tweetReply',
    params: { text, tweetId },
    failureMessage: 'Yanıt tweet oluşturulamadı',
    errorMessage: 'Reply API hatası',
    readResult: () => true
  });
  return isPosted === true;
}

export async function postTweet(kesinti: Kesinti, isDryRun: boolean = false): Promise<boolean> {
  let mainTweet = formatMainTweet(kesinti);

  if (!twitterConfig) {
    const label = isDryRun ? '[DRY RUN]' : '[TWITTER DEVRE DIŞI]';
    log(`${label} Ana tweet:`);
    log(mainTweet);
    log(`(${mainTweet.length} karakter)`);
    log('---');
    return false;
  }

  const tweetData = getTweetData(kesinti);
  mainTweet = await shortenTweet(mainTweet, 'main', tweetData);

  try {
    // Ana tweet'i at
    const tweetId = await createTweet(mainTweet);
    if (!tweetId) {
      logError(`Ana tweet atılamadı: ${kesinti.ilce} - ${kesinti.kesintiTuru}`);
      log(`Tweet içeriği (${mainTweet.length} karakter):\n${mainTweet}`);
      return false;
    }
    success(`Ana tweet atıldı: ${kesinti.ilce} - ${kesinti.kesintiTuru} (ID: ${tweetId})`);

    // Yanıt tweet şimdilik devre dışı
    // const replyTweet = formatReplyTweet(kesinti);
    // const shortenedReply = await shortenTweet(replyTweet, 'reply');
    // const replySuccess = await replyToTweet(shortenedReply, tweetId);
    // if (replySuccess) {
    //   success(`Yanıt tweet atıldı: ${kesinti.ilce}`);
    // } else {
    //   warn(`Yanıt tweet atılamadı: ${kesinti.ilce}`);
    //   log(`Reply içeriği (${shortenedReply.length} karakter):\n${shortenedReply}`);
    // }

    return true;
  } catch (err) {
    logError('Tweet atılamadı:', err);
    return false;
  }
}

export async function postMultipleTweets(kesintiler: Kesinti[], isDryRun: boolean = false): Promise<Kesinti[]> {
  const successfulKesintiler: Kesinti[] = [];

  for (const kesinti of kesintiler) {
    const success = await postTweet(kesinti, isDryRun);
    if (success) {
      successfulKesintiler.push(kesinti);
    }

    // Rate limit için bekle
    if (twitterConfig) {
      await delay(RETRY_DELAY_MS);
    }
  }

  return successfulKesintiler;
}
