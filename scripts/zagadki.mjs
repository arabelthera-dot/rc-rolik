// Ролики-загадки музея искусства (Р909, перечень п.26) — машиной из поля zum файла дня rc-site, 3–5 выпусков на день.
// Как в мире: Rijksmuseum, Operation Night Watch — короткие выпуски по одной детали «Ночного дозора» из сверхкрупного скана
// (https://www.rijksmuseum.nl/en/stories/operation-night-watch); данные ролика — входные props из записи дня, не копия руками
// (https://www.remotion.dev/docs/passing-props).
// Источник — src/content/dni-shablon/iskusstvo/ММ-ДД.yaml rc-site (RC_SITE=<копия> или RC_SITE_REF=<ветка>, по умолчанию main):
//   zum.sparks (t — что это, d — пояснение) и zum.detali.celi (n — что найти, d), точки x, y на картине zum.src;
//   название и автор — из head.title («Тройка» · Василий Перов — …).
// Один выпуск — одна деталь, 15–20 с: вопрос в начале (spark: деталь крупно — «что это?»; cel: картина целиком — «найдите …»),
// счёт «три, два, один» на картине целиком, ответ в конце (деталь крупно, t/n и d), короткая концовка.
// d длиннее окна — берётся первое предложение, короче — счёт «Подумайте. Три. Два. Один.»; выпуск вне 15–20 с по оценке голоса (13,2 знака/с, как scenarij.mjs) не пишется.
// Деталей меньше трёх или выпусков в окне меньше трёх — день не пишется, код 2 (причина — в выводе).
// Выключено по умолчанию: пишет только с --v=<папка> (<папка>/days/ММ-ДД-zN.json и <папка>/kadry/ММ-ДД-zN/), в days/ репо —
// только с --v=. ; поля sajt нет — render.yml не делает выпуск на сайт, rolik-na-sait их не носит.
// Запуск: node scripts/zagadki.mjs 01-01..01-02 [--proba | --v=<папка>]
// Откат: удалить этот файл и строку vid в check.mjs; прежние ролики дня не задеты.
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

const MUZEJ = 'iskusstvo';
const REF = process.env.RC_SITE_REF || 'main';
const RAW = `https://raw.githubusercontent.com/arabelthera-dot/rc-site/${REF === 'main' ? 'main' : `refs/heads/${REF}`}`;
const ZNAKOV_V_SEK = 13.2; // как scenarij.mjs: оценка длины по знакам озвучки
export const MIN_SEK = 15, MAX_SEK = 20;
const MIN_VYPUSKOV = 3, MAX_VYPUSKOV = 5;
const ZUM_SHIR = [0.3, 0.22, 0.16]; // деталь — доля ширины картины (у ролика дня 0,38: загадке крупнее); точка не в полосе 9:16 — уже
const KONEC = { id: 'cta', say: 'Вся картина — на сайте «Русская цивилизация».', show: 'Вся картина — на сайте «Русская цивилизация»', image: null, fx: 'endcard', labels: { deco: 'none' } };
const argi = process.argv.slice(2);
const PROBA = argi.includes('--proba');
const flag = (imya) => argi.find((x) => x.startsWith(`--${imya}=`))?.slice(imya.length + 3);
const KUDA = flag('v') ? path.resolve(flag('v')) : null;

async function sajt(rel, kak = 'text') {
  if (process.env.RC_SITE) {
    const f = path.join(process.env.RC_SITE, rel);
    if (!fs.existsSync(f)) return null;
    return kak === 'text' ? fs.readFileSync(f, 'utf8') : fs.readFileSync(f);
  }
  const r = await fetch(`${RAW}/${rel}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`rc-site ${rel}: HTTP ${r.status}`);
  return kak === 'text' ? r.text() : Buffer.from(await r.arrayBuffer());
}
// правило сайта failPublic (src/lib/den-obshchee.mjs), как в scenarij.mjs
const failPublic = (src) => path.posix.join('public', String(src).startsWith('/') ? path.posix.normalize(String(src).split(/[?#]/)[0]) : path.posix.join(`/muzei/${MUZEJ}/`, String(src).split(/[?#]/)[0]));
const razmer = (b) => {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
};
// crop 16:9 вокруг точки, в пределах картины (как zumCrop scenarij.mjs). Шаблон кладёт кадр objectFit: cover (Video.tsx) —
// в 9:16 видна средняя полоса crop шириной (9/16)/(16/9) ≈ 32 %; точка у края картины туда не попадает, тогда crop уже,
// не помогло и на 0,16 — null (выпуск не пишется: в телефоне детали не видно).
const crop = (x, y, r) => {
  for (const w of ZUM_SHIR) {
    const h = Math.min(1, (w * r.w) / r.h * (9 / 16));
    const x0 = Math.min(Math.max(x - w / 2, 0), 1 - w), y0 = Math.min(Math.max(y - h / 2, 0), 1 - h);
    const polosa = Math.min(1, (9 / 16) / ((w * r.w) / (h * r.h))), u = (x - x0) / w, v = (y - y0) / h;
    const vidnoV = Math.abs(u - 0.5) <= polosa / 2 * 0.8, vidnoG = Math.abs(v - 0.5) <= 0.4;
    if (vidnoV && vidnoG) return [x0, y0, x0 + w, y0 + h].map((c) => +c.toFixed(3));
  }
  return null;
};
const chistyj = (s) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/([^.!?…»]»*)$/, '$1.');
const pervoe = (s) => chistyj(s).match(/^.+?[.!?…](?=\s+[А-ЯЁ«]|$)/)?.[0] ?? chistyj(s);
const sMaloj = (s) => (/^[А-ЯЁ][а-яё]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const bezTochki = (s) => String(s).replace(/[.!?…]+$/, '');
export const sek = (segs) => segs.reduce((n, s) => n + String(s.say ?? '').length, 0) / ZNAKOV_V_SEK;

// сцены одного выпуска; dlinnoe=false — d только первым предложением, dolgo — счёт с «Подумайте.» (короткой детали до 15 с)
const VARIANTY = [[true, false], [true, true], [false, false], [false, true]];
function vypusk(det, kartina, dlinnoe, dolgo = false) {
  const nazv = `Картина ${kartina.nazv}${kartina.avtor ? `, ${kartina.avtor}` : ''}.`;
  const d = dlinnoe ? chistyj(det.d) : pervoe(det.d);
  const vopros = det.vid === 'spark' ? `${nazv} Что это за деталь?` : `${nazv} Найдите ${bezTochki(det.n)}.`;
  const otvet = det.vid === 'spark' ? `Ответ: ${sMaloj(bezTochki(det.t))}. ${d}` : `Вот здесь. ${d}`;
  return [
    { id: 'vopros', say: vopros, show: vopros, fx: 'photo', image: det.vid === 'spark' ? 'detal' : 'kartina' },
    { id: 'schet', say: dolgo ? 'Подумайте. Три. Два. Один.' : 'Три. Два. Один.', show: '3 · 2 · 1', fx: 'photo', image: 'kartina' },
    { id: 'otvet', say: otvet, show: otvet, fx: 'photo', image: 'detal' },
    KONEC,
  ];
}

async function den(key) {
  const yt = await sajt(`src/content/dni-shablon/${MUZEJ}/${key}.yaml`);
  if (!yt) return { key, otkaz: `нет страницы src/content/dni-shablon/${MUZEJ}/${key}.yaml` };
  const st = yaml.load(yt);
  if (!st.zum?.src) return { key, otkaz: 'нет zum.src — загадкам не на чем стоять' };
  const [nazv, avtor] = (String(st.head?.title ?? '').match(/^(«[^»]+»)\s*·\s*([^—]+?)\s*—/) ?? []).slice(1);
  if (!nazv) return { key, otkaz: `head.title «${st.head?.title ?? ''}» не в виде «Название» · Автор — …` };
  const dets = [
    ...(st.zum.sparks || []).filter((t) => t.t && t.d).map((t) => ({ ...t, vid: 'spark' })),
    ...(st.zum.detali?.celi || []).filter((t) => t.n && t.d).map((t) => ({ ...t, vid: 'cel' })),
  ].filter((t) => Number.isFinite(+t.x) && Number.isFinite(+t.y));
  if (dets.length < MIN_VYPUSKOV) return { key, otkaz: `деталей зума с текстом ${dets.length} (zum.sparks + zum.detali.celi), нужно не меньше ${MIN_VYPUSKOV}` };
  const b = await sajt(failPublic(st.zum.src), 'bin');
  if (!b) return { key, otkaz: `нет файла картины ${failPublic(st.zum.src)} на сайте` };
  const r = razmer(b);
  if (!r) return { key, otkaz: `не прочитан размер ${failPublic(st.zum.src)}` };
  const gotovo = [], mimo = [];
  for (const det of dets) {
    if (gotovo.length >= MAX_VYPUSKOV) break;
    const kr = crop(+det.x, +det.y, r);
    if (!kr) { mimo.push(`«${det.t ?? det.n}»: точка ${det.x}, ${det.y} у края картины — в кадре телефона 9:16 не видна`); continue; }
    const segs = VARIANTY.map(([dl, dg]) => vypusk(det, { nazv, avtor }, dl, dg)).find((s) => sek(s) >= MIN_SEK && sek(s) <= MAX_SEK);
    const imya = det.t ?? det.n;
    if (!segs) { mimo.push(`«${imya}»: ${sek(vypusk(det, { nazv, avtor }, false)).toFixed(1)}–${sek(vypusk(det, { nazv, avtor }, true, true)).toFixed(1)} с, нужно ${MIN_SEK}–${MAX_SEK}`); continue; }
    const id = `${key}-z${gotovo.length + 1}`;
    const f = `kadry/${id}/${path.basename(failPublic(st.zum.src))}`;
    gotovo.push({
      id, imya, dlit: +sek(segs).toFixed(1), f,
      cfg: {
        id,
        vid: 'zagadka',
        source_md: `rc-site src/content/dni-shablon/${MUZEJ}/${key}.yaml (zum.${det.vid === 'spark' ? 'sparks' : 'detali.celi'} «${imya}», head.title) — собрано scripts/zagadki.mjs`,
        voice: 'ru-RU-DmitryNeural',
        rate: '+18%',
        segments: segs,
        images: {
          kartina: { src: f, parallax: false },
          detal: { src: f, parallax: false, crop: kr },
        },
      },
    });
  }
  if (gotovo.length < MIN_VYPUSKOV) return { key, otkaz: `в окне ${MIN_SEK}–${MAX_SEK} с выпусков ${gotovo.length}, нужно ${MIN_VYPUSKOV}; мимо: ${mimo.join('; ')}` };
  return { key, gotovo, mimo, b, vsego: dets.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const dni = [];
  for (const a of argi.filter((x) => !x.startsWith('--'))) {
    const m = a.match(/^(\d\d)-(\d\d)(?:\.\.(\d\d)-(\d\d))?$/);
    if (!m) { console.error(`ОСТАНОВ: день — ММ-ДД или ММ-ДД..ММ-ДД, а не ${a}`); process.exit(1); }
    for (let d = +m[2]; d <= +(m[4] ?? m[2]); d++) dni.push(`${m[1]}-${String(d).padStart(2, '0')}`);
  }
  if (!dni.length) { console.error('запуск: node scripts/zagadki.mjs 01-01..01-02 [--proba | --v=<папка>]'); process.exit(1); }
  let plohih = 0;
  for (const key of dni) {
    const d = await den(key);
    if (d.otkaz) { plohih++; console.log(`✗ ${key}: ${d.otkaz}`); continue; }
    console.log(`✓ ${key}: выпусков ${d.gotovo.length} из ${d.vsego} деталей зума`);
    for (const v of d.gotovo) console.log(`  ${v.id} ~${v.dlit} с — «${v.imya}»`);
    for (const m of d.mimo) console.log(`  мимо: ${m}`);
    if (PROBA || !KUDA) continue;
    fs.mkdirSync(path.join(KUDA, 'days'), { recursive: true });
    for (const v of d.gotovo) {
      fs.mkdirSync(path.join(KUDA, path.dirname(v.f)), { recursive: true });
      fs.writeFileSync(path.join(KUDA, v.f), d.b);
      fs.writeFileSync(path.join(KUDA, 'days', `${v.id}.json`), `${JSON.stringify(v.cfg, null, 2)}\n`);
    }
    console.log(`  записано в ${path.relative(process.cwd(), KUDA) || '.'}/days/${key}-z1..z${d.gotovo.length}.json`);
  }
  if (!KUDA && !PROBA) console.log('ничего не записано: выключено по умолчанию — --v=<папка> для записи, --proba для мерила');
  process.exit(plohih ? 2 : 0);
}
