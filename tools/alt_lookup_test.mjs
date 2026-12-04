const ISBN = process.argv[2] || '9780786970117';

const RPG_SHOPS = [
  'just4fun.ca',
  'cosmicgroup.eu',
  'kelz0r.dk',
  'efantasy.gr',
  'gocomix.it',
  'robotto.se',
  'nobleknight.com',
  'drivethrurpg.com',
  'rpggeek.com',
  'boardgamegeek.com',
  'miniaturemarket.com',
  'gamenerdz.com',
  'coolstuffinc.com',
  'meeplemart.com',
  '401games.ca',
];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&([a-z]+);/gi, (_, name) => ENTITIES[name.toLowerCase()] ?? `&${name};`);
}

function stripTags(value) {
  return decode(value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function meta(html, property) {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`, 'i'),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return decode(m[1]);
  }
  return undefined;
}

function jsonLd(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && typeof item === 'object') {
          if (Array.isArray(item['@graph'])) out.push(...item['@graph']);
          else out.push(item);
        }
      }
    } catch {
      // ignore broken JSON-LD
    }
  }
  return out;
}

function pickJsonLd(items) {
  for (const item of items) {
    const type = [].concat(item['@type'] || []).join(' ').toLowerCase();
    if (type.includes('product') || type.includes('book')) return item;
  }
  return items[0];
}

async function fetchText(url, timeout = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
        accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function search(isbn) {
  const url = `https://html.duckduckgo.com/html/?q=%22${isbn}%22`;
  const html = await fetchText(url);
  if (!html) return [];

  const results = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = decode(m[1]);
    const title = stripTags(m[2]);
    let target = href;
    try {
      const parsed = new URL(href, 'https://duckduckgo.com');
      target = parsed.searchParams.get('uddg') || href;
    } catch {}
    if (!/^https?:/i.test(target)) continue;
    results.push({ url: target, title });
  }
  return results;
}

function rank(results) {
  return results
    .map((result, index) => {
      const host = new URL(result.url).hostname.replace(/^www\./, '');
      const shopIndex = RPG_SHOPS.findIndex((shop) => host.endsWith(shop));
      const score = shopIndex >= 0 ? 100 - shopIndex : 0;
      return { ...result, host, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
}

function extract(html, pageUrl, fallbackTitle) {
  const title = meta(html, 'og:title') || meta(html, 'twitter:title') || stripTags((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '') || fallbackTitle;
  const description = meta(html, 'og:description') || meta(html, 'description') || meta(html, 'twitter:description');
  const ld = pickJsonLd(jsonLd(html)) || {};
  const images = [];
  const ogImage = meta(html, 'og:image');
  if (ogImage) images.push(ogImage);
  const imgRe = /<img[^>]+(?:src|data-src|data-image)=["']([^"']+)["']/gi;
  let img;
  while ((img = imgRe.exec(html))) images.push(decode(img[1]));

  const absoluteImages = images
    .map((src) => {
      try {
        return new URL(src, pageUrl).toString();
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .filter((src) => /\.(jpe?g|png|webp|gif)(\?|$)/i.test(src));

  const image =
    absoluteImages.find((src) => /rainpos|product|cover|item|large/i.test(src)) ||
    absoluteImages[0];

  const offers = [].concat(ld.offers || [])[0] || {};
  const price = offers.price || meta(html, 'product:price:amount') || meta(html, 'og:price:amount');
  const brand = ld.brand?.name || ld.author?.name || meta(html, 'product:brand');
  const published = ld.datePublished || meta(html, 'article:published_time');

  return { title, description, image, price, brand, published, ld };
}

function publisherFromIsbn(isbn13) {
  const map = {
    '0-7869': 'Wizards of the Coast',
    '0-88038': 'TSR',
    '1-55634': 'Steve Jackson Games',
    '0-933084': 'Chaosium',
    '1-56504': 'White Wolf',
    '1-55560': 'FASA',
    '0-937279': 'R. Talsorian Games',
    '1-58994': 'Goodman Games',
  };
  // ISBN-10 registrant is the digits after the 978 prefix; match longest known prefix.
  const isbn10 = isbn13.startsWith('978') ? isbn13.slice(3) : isbn13;
  const padded = `${isbn10.slice(0, 1)}-${isbn10.slice(1, 5)}`;
  return map[padded];
}

async function main() {
  const results = rank(await search(ISBN));
  console.log('results:');
  for (const r of results.slice(0, 10)) console.log(`  ${r.score.toString().padStart(3)} ${r.host}  ${r.title}`);

  for (const r of results.slice(0, 5)) {
    const html = await fetchText(r.url);
    if (!html) continue;
    const extracted = extract(html, r.url, r.title);
    if (!extracted.image) continue;
    console.log('\nPICK:', r.host);
    console.log('  title:', extracted.title);
    console.log('  image:', extracted.image);
    console.log('  description:', (extracted.description || '').slice(0, 160));
    console.log('  price:', extracted.price, 'brand:', extracted.brand);
    console.log('  publisher from ISBN:', publisherFromIsbn(ISBN));
    break;
  }
}

main();
