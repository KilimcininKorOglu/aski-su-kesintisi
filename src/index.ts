import dotenv from 'dotenv';
dotenv.config();

import { fetchKesintiler } from './scraper';
import { loadKesintiler, saveKesintiler, findNewKesintiler, mergeKesintiler } from './storage';
import { initTwitterClient, postMultipleTweets } from './twitter';
import { initGeminiClient } from './gemini';
import { log, warn, error, success, initLogger } from './logger';

const CHECK_INTERVAL = parseInt(process.env.CHECK_INTERVAL_MS || '300000', 10); // 5 dakika
let isChecking = false;

/**
 * Runs one check cycle. It never throws, so periodic mode survives a failed cycle.
 *
 * @returns false when the check failed or a new outage could not be tweeted
 */
async function checkAndTweet(isDryRun: boolean): Promise<boolean> {
  if (isChecking) {
    warn('Önceki kontrol hala devam ediyor, bu çalışma atlanıyor.');
    return true;
  }
  isChecking = true;

  try {
    log('Kesintiler kontrol ediliyor...');

    // Mevcut kesintileri çek
    const currentKesintiler = await fetchKesintiler();
    log(`${currentKesintiler.length} kesinti bulundu.`);

    // Kayıtlı kesintileri yükle
    const storedKesintiler = loadKesintiler();
    log(`${storedKesintiler.length} kayıtlı kesinti var.`);

    // Yeni kesintileri bul
    const newKesintiler = findNewKesintiler(currentKesintiler, storedKesintiler);

    if (newKesintiler.length > 0) {
      log(`${newKesintiler.length} yeni kesinti bulundu!`);

      // Tweet at ve başarılı olanları al
      const successfulKesintiler = await postMultipleTweets(newKesintiler, isDryRun);
      log(`${successfulKesintiler.length} tweet atıldı.`);

      // Sadece başarılı tweet atılan kesintileri kaydet
      if (successfulKesintiler.length > 0) {
        const merged = mergeKesintiler(successfulKesintiler, storedKesintiler);
        saveKesintiler(merged);
        success(`${successfulKesintiler.length} kesinti kaydedildi.`);
      } else {
        warn('Hiç tweet atılamadı, kesintiler kaydedilmedi.');
      }
      return isDryRun || successfulKesintiler.length === newKesintiler.length;
    }

    log('Yeni kesinti yok.');
    return true;
  } catch (err) {
    error('Hata oluştu:', err);
    return false;
  } finally {
    isChecking = false;
  }
}

async function main(isDryRun: boolean): Promise<void> {
  initLogger();
  log('ASKİ Su Kesintisi Twitter Botu başlatılıyor...');

  // Start the Gemini client (optional)
  initGeminiClient();

  // Start the Twitter client; without it no tweet can be posted
  if (!isDryRun) await initTwitterClient();

  // First check
  await checkAndTweet(isDryRun);

  // Periodic checks
  log(`Her ${CHECK_INTERVAL / 1000} saniyede bir kontrol edilecek.`);
  setInterval(() => checkAndTweet(isDryRun), CHECK_INTERVAL);
}

// Dry run modu (tweet atmadan test)
const isDryRun = process.argv.includes('--dry');

// Tek seferlik çalıştırma modu
if (process.argv.includes('--once')) {
  (async () => {
    try {
      initLogger();
      log(isDryRun ? 'Dry run modu...' : 'Tek seferlik mod...');
      initGeminiClient();
      const isTwitterReady = isDryRun || (await initTwitterClient());
      const isCheckOk = await checkAndTweet(isDryRun);
      if (!isTwitterReady || !isCheckOk) {
        error('Çalışma başarısız oldu, ayrıntılar yukarıdaki kayıtlarda.');
        process.exit(1);
      }
      success(isDryRun ? 'Dry run tamamlandı.' : 'Tamamlandı.');
    } catch (err) {
      error('Kritik hata:', err);
      process.exit(1);
    }
    process.exit(0);
  })();
} else {
  main(isDryRun);
}
