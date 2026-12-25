#!/usr/bin/env node
/**
 * Fetch character candidates from public APIs and emit precooked data for dnd.html.
 *
 * Sources (no API keys required):
 * - AniList GraphQL (anime/manga characters)  https://anilist.co/graphiql
 * - Jikan (MyAnimeList)                         https://docs.api.jikan.moe/
 * - Wikidata SPARQL                             https://query.wikidata.org/
 *
 * Notes:
 * - Images are stored as URL links only (no downloads).
 * - Output is precooked JSON for manual review/merge into dnd.html.
 * - Mapping to DnD class/race/alignment is heuristic (keyword-based) and should be reviewed.
 *
 * Usage:
 *   node src/fetch-characters.mjs --source anilist --limit 40 > src/characters-anilist.json
 *   node src/fetch-characters.mjs --source jikan --limit 40 > src/characters-jikan.json
 *   node src/fetch-characters.mjs --source wikidata --limit 40 > src/characters-wikidata.json
 */

const args = process.argv.slice(2);
function arg(name, def=null){ const i=args.indexOf(`--${name}`); return i>=0 ? (args[i+1] ?? true) : def; }
const source = String(arg('source','anilist'));
const limit = Math.max(1, Math.min(100, Number(arg('limit', 30))));

const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));

function norm(s){ return String(s||'').toLowerCase(); }

function guessProfile(text){
  const t = norm(text);
  const has = (...ws)=>ws.some(w=>t.includes(w));
  let classId = 'fighter';
  if (has('wizard','mage','magic','spell','sorcer','witch','warlock','алхим','маг')) classId = 'wizard';
  else if (has('priest','cleric','holy','saint','healer','monk','жрец','свят')) classId = 'cleric';
  else if (has('thief','rogue','assassin','spy','ninja','вор','разбой','убийц','шпион')) classId = 'rogue';
  else if (has('archer','ranger','hunter','scout','следопыт','охот','лучник')) classId = 'ranger';
  else if (has('bard','musician','singer','poet','бард','пев')) classId = 'bard';
  else if (has('paladin','knight','crusader','паладин','рыцар')) classId = 'paladin';
  else if (has('berserk','barbar','rage','варвар','берсерк')) classId = 'barbarian';
  else if (has('warrior','soldier','swordsman','fighter','воин','мечник')) classId = 'fighter';

  let raceId = 'human';
  if (has('elf','elven','эльф')) raceId = 'elf';
  else if (has('dwarf','дварф','гномик')) raceId = 'dwarf';
  else if (has('halfling','hobbit','хоббит','полурос')) raceId = 'halfling';
  else if (has('orc','орк','полуорк')) raceId = 'halforc';
  else if (has('demon','devil','tiefling','демон','тифлинг')) raceId = 'tiefling';
  else if (has('gnome','гном')) raceId = 'gnome';
  else if (has('half-elf','half elf','полуэльф')) raceId = 'halfelf';

  let align = 'Истинно нейтральный';
  if (has('hero','kind','protect','save','доб','геро','защит')) align = 'Нейтрально-добрый';
  if (has('lawful','duty','captain','commander','долг','закон','рыцар')) align = 'Законно-добрый';
  if (has('rebel','chaotic good','свобод','бунтар')) align = 'Хаотично-добрый';
  if (has('villain','evil','cruel','злод','жесток')) align = 'Нейтрально-злой';
  if (has('chaotic evil','maniac','безум')) align = 'Хаотично-злой';
  if (has('tyrant','lawful evil','тиран')) align = 'Законно-злой';

  let backstory = 'road';
  if (has('revenge','avenge','мест')) backstory = 'revenge';
  else if (has('mentor','student','study','academy','учен','академ')) backstory = 'mentor';
  else if (has('duty','soldier','guard','knight','долг','служ')) backstory = 'duty';
  else if (has('escape','prison','slave','бежал','плен')) backstory = 'escape';
  else if (has('loss','tragic','dead family','потер')) backstory = 'loss';
  else if (has('secret','mystery','тайн')) backstory = 'secret';
  else if (has('home','family','дом','семь')) backstory = 'home';

  return {classId, raceId, align, backstory};
}

function toFigure({name, src, cat, subcat, img, blurb, tags=[]}){
  const profile = guessProfile([name, src, subcat, blurb, ...(tags||[])].join(' '));
  return {
    name,
    src,
    cat,
    subcat,
    icon: '🎭',
    img: img || '',          // URL only, never downloaded
    blurb: blurb || '',
    tags: tags || [],
    ...profile,
  };
}

async function fetchAniList(n){
  // Popular characters from popular media; paginated.
  const out = [];
  let page = 1;
  while (out.length < n) {
    const query = `
      query($page:Int,$perPage:Int){
        Page(page:$page, perPage:$perPage){
          characters(sort:FAVOURITES_DESC){
            name { full native }
            image { medium }
            description(asHtml:false)
            media(perPage:1, sort:POPULARITY_DESC){
              nodes { title { romaji english native } type format genres }
            }
          }
        }
      }`;
    const res = await fetch('https://graphql.anilist.co', {
      method:'POST',
      headers:{'Content-Type':'application/json','Accept':'application/json'},
      body: JSON.stringify({query, variables:{page, perPage: Math.min(25, n-out.length)}})
    });
    if (!res.ok) throw new Error(`AniList ${res.status}`);
    const json = await res.json();
    const chars = json?.data?.Page?.characters || [];
    if (!chars.length) break;
    for (const c of chars) {
      const media = c.media?.nodes?.[0];
      const title = media?.title?.english || media?.title?.romaji || media?.title?.native || 'Anime';
      const genres = (media?.genres||[]).slice(0,3);
      const desc = String(c.description||'').replace(/\s+/g,' ').slice(0,220);
      out.push(toFigure({
        name: c.name?.full || c.name?.native,
        src: title,
        cat: 'anime',
        subcat: (media?.format === 'MOVIE') ? 'Фэнтези' : 'Сёнен',
        img: c.image?.medium || '',
        blurb: desc,
        tags: genres,
      }));
      if (out.length >= n) break;
    }
    page++;
    await sleep(700);
  }
  return out.slice(0,n);
}

async function fetchJikan(n){
  const out = [];
  let page = 1;
  while (out.length < n) {
    const url = `https://api.jikan.moe/v4/top/characters?page=${page}&limit=${Math.min(25, n-out.length)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Jikan ${res.status}`);
    const json = await res.json();
    const data = json?.data || [];
    if (!data.length) break;
    for (const c of data) {
      const about = String(c.about||'').replace(/\s+/g,' ').slice(0,220);
      out.push(toFigure({
        name: c.name,
        src: c.name_kanji ? `Anime/Manga (${c.name_kanji})` : 'Anime/Manga',
        cat: 'anime',
        subcat: 'Сёнен',
        img: c.images?.jpg?.image_url || '',
        blurb: about,
        tags: (c.nicknames||[]).slice(0,3),
      }));
      if (out.length >= n) break;
    }
    page++;
    await sleep(900); // Jikan rate limit friendly
  }
  return out.slice(0,n);
}

async function fetchWikidata(n){
  // Fictional humans/characters with images and descriptions. Simple starter query.
  const sparql = `
SELECT ?item ?itemLabel ?itemDescription ?image ?workLabel WHERE {
  ?item wdt:P31/wdt:P279* wd:Q95074 .   # fictional character
  ?item wdt:P18 ?image .
  OPTIONAL { ?item wdt:P1080 ?work . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "ru,en". }
}
LIMIT ${Math.max(20, n)}
`;
  const url = 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(sparql);
  const res = await fetch(url, { headers: { 'Accept':'application/sparql-results+json', 'User-Agent':'dnd-character-picker/1.0 (educational project)' } });
  if (!res.ok) throw new Error(`Wikidata ${res.status}`);
  const json = await res.json();
  const rows = json?.results?.bindings || [];
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const name = r.itemLabel?.value;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const blurb = r.itemDescription?.value || '';
    out.push(toFigure({
      name,
      src: r.workLabel?.value || 'Fiction / Wiki',
      cat: 'books',
      subcat: 'Фэнтези',
      img: r.image?.value || '', // URL only
      blurb,
      tags: [],
    }));
    if (out.length >= n) break;
  }
  return out;
}

async function main(){
  let items = [];
  if (source === 'anilist') items = await fetchAniList(limit);
  else if (source === 'jikan') items = await fetchJikan(limit);
  else if (source === 'wikidata') items = await fetchWikidata(limit);
  else throw new Error(`Unknown source: ${source}. Use anilist|jikan|wikidata`);

  const payload = {
    source,
    fetchedAt: new Date().toISOString(),
    count: items.length,
    note: "Precooked candidates. Review mapping (class/race/align/backstory) before merging into dnd.html. Images are URLs only.",
    items,
  };
  process.stdout.write(JSON.stringify(payload, null, 2));
}

main().catch(err => { console.error(err); process.exit(1); });
