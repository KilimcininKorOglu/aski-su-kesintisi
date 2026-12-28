import axios from 'axios';
import * as cheerio from 'cheerio';
import { Kesinti, generateKesintiId } from './types';
import { log, error as logError } from './logger';

const ASKI_URL = 'https://www.aski.gov.tr/tr/Kesinti.aspx';

export async function fetchKesintiler(): Promise<Kesinti[]> {
  try {
    const response = await axios.get(ASKI_URL, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      timeout: 30000
    });

    const $ = cheerio.load(response.data);
    return parseKesintiler($);
  } catch (err) {
    logError('ASKİ sayfası çekilemedi:', err);
    throw err;
  }
}

function parseKesintiler($: cheerio.CheerioAPI): Kesinti[] {
  const kesintiler: Kesinti[] = [];

  // Every outage card is one li element
  $('li').each((_, li) => {
    const $li = $(li);
    const h4Texts = $li.find('h4').map((_, h4) => $(h4).text().trim()).get();
    const kesinti = parseCard($li.text(), h4Texts);
    if (kesinti) kesintiler.push(kesinti);
  });

  return kesintiler;
}

/** Parses the text of one li element; returns null when it is not a complete outage card. */
function parseCard(text: string, h4Texts: string[]): Kesinti | null {
  if (!text.includes('Arıza Tarihi:') || !text.includes('Tamir Tarihi:')) return null;

  const { ilce, kesintiTuru } = parseHeadings(h4Texts);
  if (!ilce) return null;

  const arizaTarihi = extract(text, /Arıza Tarihi:\s*(\d{1,2}\.\d{2}\.\d{4}\s+\d{2}:\d{2}:\d{2})/);
  const tamirTarihi = extract(text, /Tamir Tarihi:\s*(\d{1,2}\.\d{2}\.\d{4}\s+\d{2}:\d{2}:\d{2})/);
  if (!arizaTarihi || !tamirTarihi) return null;

  const kesintiData = {
    ilce,
    kesintiTuru,
    arizaTarihi,
    tamirTarihi,
    detay: extract(text, /Detay:\s*([\s\S]*?)(?=Etkilenen Yerler:|$)/),
    etkilenenYerler: extract(
      text,
      /Etkilenen Yerler:\s*([\s\S]*?)(?=Arıza Tarihi:|Tamir Tarihi:|Detay:|Planlı Kesinti|Plansız Kesinti|$)/
    ).replace(/\s+/g, ' ')
  };

  return { id: generateKesintiId(kesintiData), ...kesintiData };
}

/** Reads the district and the outage type from the headings of a card. */
function parseHeadings(h4Texts: string[]): { ilce: string; kesintiTuru: string } {
  let ilce = '';
  let kesintiTuru = 'Plansız Kesinti';

  for (const h4Text of h4Texts) {
    if (h4Text.includes('Planlı Kesinti')) {
      kesintiTuru = 'Planlı Kesinti';
    } else if (h4Text.includes('Plansız Kesinti')) {
      kesintiTuru = 'Plansız Kesinti';
    } else if (/^[A-ZİĞÜŞÖÇI\s]+$/.test(h4Text) && h4Text.length > 2) {
      ilce = h4Text;
    }
  }

  return { ilce, kesintiTuru };
}

/** Returns the trimmed first group of the pattern, or an empty string without a match. */
function extract(text: string, pattern: RegExp): string {
  return text.match(pattern)?.[1].trim() ?? '';
}

// Test amaçlı çalıştırma
if (require.main === module) {
  const debugMode = process.argv.includes('--debug');

  if (debugMode) {
    axios.get(ASKI_URL).then(response => {
      const $ = cheerio.load(response.data);
      // Tüm "Arıza Tarihi" içeren metinleri say
      const bodyText = $('body').text();
      const count = (bodyText.match(/Arıza Tarihi:/g) || []).length;
      console.log(`Toplam "Arıza Tarihi:" sayısı: ${count}`);
    });
  } else {
    fetchKesintiler()
      .then(kesintiler => {
        console.log(`Toplam ${kesintiler.length} kesinti bulundu:\n`);
        kesintiler.forEach((k, i) => {
          console.log(`${i + 1}. ${k.ilce} - ${k.kesintiTuru}`);
          console.log(`   Arıza: ${k.arizaTarihi}`);
          console.log(`   Tamir: ${k.tamirTarihi}`);
          console.log(`   ID: ${k.id}\n`);
        });
      })
      .catch(console.error);
  }
}
