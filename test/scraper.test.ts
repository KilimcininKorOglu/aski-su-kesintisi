import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { SECRETS, callsNamed, createBot, page } from './helpers/bot';

// Source: README, "Veri Kaynağı", "Benzersiz Kimlik" and "Tweet Formatı".
test('outage cards are parsed, identified and tweeted in the documented format', async t => {
  const run = await createBot(t, page(
    { etkilenenYerler: 'Demetevler   Mahallesi,\n Demetlale Mahallesi' },
    { ilce: 'GÖLBAŞI', kesintiTuru: 'Planlı Kesinti', detay: 'Bakım' },
    { ilce: 'küçük harf' },
    { ilce: 'MAMAK', tamirTarihi: 'belirsiz' }
  )).run(['--once'], { env: SECRETS });

  const id = createHash('sha256')
    .update('YENİMAHALLE|4.01.2026 11:10:00|Plansız Kesinti|Demetevler Mahallesi, Demetlale Mahallesi')
    .digest('hex')
    .slice(0, 16);
  assert.deepEqual(run.stored[0], {
    id,
    ilce: 'YENİMAHALLE',
    kesintiTuru: 'Plansız Kesinti',
    arizaTarihi: '4.01.2026 11:10:00',
    tamirTarihi: '4.01.2026 23:55:00',
    detay: 'Boru arızası',
    etkilenenYerler: 'Demetevler Mahallesi, Demetlale Mahallesi'
  });
  assert.deepEqual(run.stored.map(k => [k.ilce, k.kesintiTuru, k.detay]).slice(1), [
    ['GÖLBAŞI', 'Planlı Kesinti', 'Bakım']
  ]);

  const tweets = callsNamed(run, 'createTweet').map(call => call.text);
  assert.equal(tweets[0], [
    '⚠️ YENİMAHALLE - Plansız Kesinti',
    '',
    '📅 4.01.2026 11:10:00 - 4.01.2026 23:55:00',
    '📍 Demetevler Mahallesi, Demetlale Mahallesi',
    '',
    '#AnkaraSuKesintisi #ASKİ #Yenimahalle'
  ].join('\n'));
  assert.match(tweets[1] ?? '', /^🔧 GÖLBAŞI - Planlı Kesinti[^]*#Golbasi$/);
});
