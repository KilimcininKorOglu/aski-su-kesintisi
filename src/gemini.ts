import { GoogleGenerativeAI } from '@google/generative-ai';
import { log, warn, error as logError } from './logger';

let genAI: GoogleGenerativeAI | null = null;
let model: any = null;

const TWEET_MAX_LENGTH = parseInt(process.env.TWEET_MAX_LENGTH || '280', 10);
const GEMINI_RATE_LIMIT_DELAY = parseInt(process.env.GEMINI_RATE_LIMIT_DELAY || '4000', 10);
const MAX_GEMINI_RETRIES = 10;

async function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function initGeminiClient(): boolean {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    warn('GEMINI_API_KEY eksik. Tweet kısaltma devre dışı.');
    return false;
  }

  genAI = new GoogleGenerativeAI(apiKey);
  model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash-lite' });
  log('Gemini API başarıyla yapılandırıldı.');
  return true;
}

export interface TweetData {
  emoji: string;
  ilce: string;
  kesintiTuru: string;
  tarih: string;
  etkilenenYerler: string;
  hashtags: string;
}

function formatTweetFromData(data: TweetData): string {
  return `${data.emoji} ${data.ilce} - ${data.kesintiTuru}

📅 ${data.tarih}
📍 ${data.etkilenenYerler}

${data.hashtags}`;
}

async function generateText(prompt: string): Promise<string> {
  const result = await model.generateContent(prompt);
  const response = await result.response;
  return response.text().trim();
}

/** Reads the wait time that Gemini asks for, or three times the normal delay without one. */
function getErrorWaitTime(err: any): number {
  const retryInfo = err?.errorDetails?.find((d: any) => d['@type']?.includes('RetryInfo'));
  const retryAfter = retryInfo?.retryDelay;
  return retryAfter ? parseInt(retryAfter) * 1000 : GEMINI_RATE_LIMIT_DELAY * 3;
}

async function waitAfterError(err: any): Promise<void> {
  const waitTime = getErrorWaitTime(err);
  if (err?.status === 429) {
    warn(`Gemini rate limit. ${waitTime / 1000} saniye bekleniyor...`);
  } else if (err?.status === 503) {
    warn(`Gemini overload. ${waitTime / 1000} saniye bekleniyor...`);
  } else {
    logError(`Gemini API hatası. ${waitTime / 1000} saniye bekleniyor...`, err);
  }
  await delay(waitTime);
}

export async function shortenPlaces(etkilenenYerler: string, maxLength: number): Promise<string> {
  if (!model) {
    return etkilenenYerler.substring(0, maxLength);
  }

  const prompt = `Bu mahalle/bölge listesini ${maxLength} karakter veya daha az olacak şekilde kısalt.
Kurallar:
- Sadece 2-3 önemli mahalle yaz
- Sonuna "vb." ekle
- Yanıt olarak SADECE kısaltılmış listeyi ver, başka açıklama ekleme

Liste:
${etkilenenYerler}`;

  for (let attempt = 0; attempt < MAX_GEMINI_RETRIES; attempt++) {
    try {
      const shortened = await generateText(prompt);
      await delay(GEMINI_RATE_LIMIT_DELAY);
      return shortened || etkilenenYerler;
    } catch (err) {
      await waitAfterError(err);
    }
  }

  warn(`Gemini ${MAX_GEMINI_RETRIES} denemede başarısız oldu. Orijinal metin kullanılıyor.`);
  return etkilenenYerler;
}

/** Shortens only the places and keeps the template; returns null when that is not enough. */
async function shortenWithTemplate(tweetData: TweetData): Promise<string | null> {
  const baseLength = formatTweetFromData({ ...tweetData, etkilenenYerler: '' }).length;
  const maxPlacesLength = TWEET_MAX_LENGTH - baseLength - 20;
  if (maxPlacesLength <= 20) return null;

  const shortenedPlaces = await shortenPlaces(tweetData.etkilenenYerler, maxPlacesLength);
  const newTweet = formatTweetFromData({ ...tweetData, etkilenenYerler: shortenedPlaces });
  return newTweet.length <= TWEET_MAX_LENGTH ? newTweet : null;
}

function buildShorteningPrompt(text: string, type: 'main' | 'reply'): string {
  return type === 'main'
    ? `Bu su kesintisi duyurusunu MUTLAKA ${TWEET_MAX_LENGTH} karakter veya daha az olacak şekilde kısalt.
Kurallar:
- Formatı AYNEN koru (satır sonları dahil)
- Emoji'leri koru (⚠️, 🔧, 📅, 📍)
- Hashtag'leri koru
- Tarih bilgisini koru
- İlçe adını koru
- Sadece mahalle listesini kısalt, 2-3 mahalle yaz ve "vb." ekle
- Yanıt olarak SADECE kısaltılmış tweet metnini ver

Tweet:
${text}`
    : `Bu kesinti açıklamasını MUTLAKA ${TWEET_MAX_LENGTH} karakter veya daha az olacak şekilde kısalt.
Kurallar:
- "📋 Kesinti Açıklaması:" başlığını koru
- Ana mesajı özetle
- Gereksiz cümleleri çıkar
- Yanıt olarak SADECE kısaltılmış metni ver

Metin:
${text}`;
}

/** Logs why a shortened text cannot be used, and tells whether it can. */
function isUsable(shortened: string): boolean {
  if (shortened.length > TWEET_MAX_LENGTH) {
    warn(`Gemini kısaltması hala uzun: ${shortened.length} karakter. Tekrar deneniyor...`);
    return false;
  }
  if (shortened.length === 0) {
    warn('Gemini boş yanıt döndü. Tekrar deneniyor...');
    return false;
  }
  return true;
}

async function shortenWholeText(text: string, type: 'main' | 'reply'): Promise<string> {
  const prompt = buildShorteningPrompt(text, type);

  for (let attempt = 0; attempt < MAX_GEMINI_RETRIES; attempt++) {
    try {
      const shortened = await generateText(prompt);
      const isDone = isUsable(shortened);
      if (isDone) log(`Tweet kısaltıldı: ${text.length} -> ${shortened.length} karakter`);
      await delay(GEMINI_RATE_LIMIT_DELAY);
      if (isDone) return shortened;
    } catch (err) {
      await waitAfterError(err);
    }
  }

  warn(`Gemini ${MAX_GEMINI_RETRIES} denemede tweet kısaltamadı. Orijinal metin kullanılıyor.`);
  return text;
}

export async function shortenTweet(text: string, type: 'main' | 'reply', tweetData?: TweetData): Promise<string> {
  if (text.length <= TWEET_MAX_LENGTH) {
    return text;
  }

  if (!model) {
    warn(`Tweet ${text.length} karakter ama Gemini API yok. Kısaltılamadı.`);
    return text;
  }

  // Main tweet: keep the template and shorten only the affected places
  if (type === 'main' && tweetData) {
    const newTweet = await shortenWithTemplate(tweetData);
    if (newTweet) {
      log(`Tweet kısaltıldı: ${text.length} -> ${newTweet.length} karakter`);
      return newTweet;
    }
  }

  // A reply, or a main tweet that is still too long: shorten the whole text
  return shortenWholeText(text, type);
}

export function getTweetMaxLength(): number {
  return TWEET_MAX_LENGTH;
}
