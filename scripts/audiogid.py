"""Озвучка аудиогида (r310): transcript-yaml -> out/audiogid/<den>.mp3 + <den>.json (длительности абзацев).
Голос, ударения и повторы — те же, что у роликов (scripts/tts.py, udareniya.json). Абзацы озвучиваются по одному на машину.
Вход: yaml дня сайта (audioguide.transcript) или отдельный yaml с верхним transcript; абзацы — строки с <p>…</p>."""
import asyncio, json, os, sys, re, subprocess, pathlib, random, time, html, hashlib
import yaml
from tts import synth, udar, dur, TRIES, slov_v_tekste, polnyj, po_chastyam, NetGolosa, ZAPAS
import zvuk

GAP = 0.6  # пауза между абзацами, с
BEZ_UDAR = 3  # из TRIES попыток — последние без знаков ударения (r685)
PAUZY = os.environ.get("AUDIO_PAUZY") == "1"  # r713 п.64: обрезка тишины по краям абзаца и паузы > 0,7 с; по умолчанию выкл.
# Запасной голос, как шаг 3 ролика (Р765, tts.py): абзац не озвучен основным голосом ни целиком, ни по частям — тот же абзац
# голосом ZAPAS того же языка; голос посреди гида не меняется: skleika видит смешение и audiogid.yml ставит весь гид
# запасным голосом (абзацы, уже озвученные им, — из кэша). AUDIO_BEZ_ZAPASA=1 — прогон уже запасной, дальше не меняет (Р906, шаг 7).
BEZ_ZAPASA = os.environ.get("AUDIO_BEZ_ZAPASA") == "1"
SMESHANO = 3  # код выхода skleika: абзацы разными голосами — весь гид запасным

def abzacy(path):
    d = yaml.safe_load(pathlib.Path(path).read_text())
    tr = (d.get("audioguide") or {}).get("transcript") or d.get("transcript")
    if not tr:
        sys.exit(f"{path}: нет transcript (ни audioguide.transcript, ни transcript)")
    den = str(d.get("den") or d.get("date") or pathlib.Path(path).stem)
    return den, [html.unescape(re.sub(r"<[^>]+>", "", p)).strip().strip("«»").strip() for p in tr]

def klyuch(path, i, voice, rate):
    """Ключ кэша абзаца (Р784): хэш текста с ударениями, голоса, темпа и обрезки пауз — тот же ключ, тот же звук."""
    s = abzacy(path)[1][int(i)]
    return hashlib.sha256(json.dumps([udar(s), s, voice, rate, PAUZY], ensure_ascii=False).encode()).hexdigest()

def v_kesh(outdir, i, voice=None):
    """Абзац озвучен полностью (та же мерка, что в skleika) и голосом voice, если задан, — его можно класть в кэш (Р784)."""
    m = json.loads((pathlib.Path(outdir) / f"p{i}.json").read_text())
    return polnyj(m["slov_golos"], m["slov_tekst"]) and (voice is None or m.get("golos", voice) == voice)

def abzac(path, i, voice, rate, outdir):
    """Один абзац -> p<i>.mp3 + p<i>.json. Каждый абзац — на своей машине (matrix в audiogid.yml):
    служба душит одну машину после ~минуты звука подряд, ролики (~55 с) проходят, весь аудиогид — нет (r310)."""
    _, txt = abzacy(path)
    i = int(i); s = txt[i]
    out = pathlib.Path(outdir); out.mkdir(parents=True, exist_ok=True)
    mp3 = out / f"p{i}.mp3"
    try:
        words, bez = ozvuchit_abzac(i, s, voice, rate, mp3)
    except NetGolosa as e:
        zapas = None if BEZ_ZAPASA else ZAPAS.get(voice)
        if not zapas:
            sys.exit(f"абзац {i}: голос {voice} не получен (повтор {TRIES} раз, по частям{'' if BEZ_ZAPASA else ', запасного нет'}): ответ службы {e}")
        print(f"::warning::абзац {i}: голос {voice} не получен ({e}) — абзац голосом {zapas}, гид целиком переозвучит audiogid.yml", flush=True)
        voice = zapas
        words, bez = ozvuchit_abzac(i, s, voice, rate, mp3)
    if PAUZY: zvuk.pauzy(mp3)  # до замера длительности: начала абзацев в <den>.json — по сжатому звуку
    # все ли фразы озвучены: число слов от службы против слов в тексте
    src = slov_v_tekste(s)
    d = dur(mp3)
    (out / f"p{i}.json").write_text(json.dumps({"i": i, "dur": round(d, 2), "slov_tekst": src, "slov_golos": len(words), "bez_udarenij": bez, "golos": voice}))
    print(f"  абзац {i}: {d:5.1f} с, слов {len(words)}/{src}, голос {voice}" + (" — БЕЗ знаков ударения" if bez else ""), flush=True)

def ozvuchit_abzac(i, s, voice, rate, mp3):
    """Абзац одним голосом: повтор с растущей паузой, затем по частям; не вышло — NetGolosa."""
    bez = False
    for k in range(TRIES):  # повтор с растущей паузой, как в tts.py (r260, r264)
        # знак ударения U+0301 из udareniya.json служба иногда не берёт: ns-02-01 абзац 4 — 0 из 6 со знаками, 5 из 6 без (r685);
        # последние BEZ_UDAR попыток — без знаков, гид не застревает; в p<i>.json и сводке — bez_udarenij
        bez = k >= TRIES - BEZ_UDAR
        try:
            words = asyncio.run(synth(s if bez else udar(s), voice, rate, mp3))
            if not words or mp3.stat().st_size < 1000: raise RuntimeError("пустой ответ")
            # неполный ответ — тот же повтор (Р789): раньше брался с первой попытки и валил skleika «не полностью»;
            # после последней попытки остаётся последний ответ, мерка в skleika прежняя
            if k < TRIES - 1 and not polnyj(len(words), slov_v_tekste(s)): raise RuntimeError(f"неполный ответ, слов {len(words)}/{slov_v_tekste(s)}")
            break
        except Exception as e:
            if k == TRIES - 1:
                # шаг 2, как у ролика (Р765): абзац по частям без знаков ударения и склейка;
                # 01-01 Кустодиев: 6 из 14 абзацев — NoAudioReceived 6 из 6 целиком, ролик того же дня прошёл частями
                words, bez = po_chastyam(f"абзац {i}", s, voice, rate, mp3, e), True
                break
            p = min(3 * 2 ** k, 60) + random.uniform(0, 3)
            print(f"  абзац {i}: попытка {k + 1} из {TRIES} — {type(e).__name__}, жду {p:.0f} с", flush=True)
            time.sleep(p)
    return words, bez

def skleika(path, voice, rate, outdir, den=""):
    """p*.mp3 всех абзацев -> <den>.mp3 + <den>.json (начало и длительность абзацев)."""
    den0, txt = abzacy(path)
    den = den or den0
    out = pathlib.Path(outdir)
    parts, segs, golosa, t = [], [], set(), 0.0
    for i in range(len(txt)):
        m = json.loads((out / f"p{i}.json").read_text())
        golosa.add(m.get("golos", voice))
        segs.append({"i": i, "start": round(t, 2), **{k: m[k] for k in ("dur", "slov_tekst", "slov_golos")}, "bez_udarenij": m.get("bez_udarenij", False)})
        parts.append(out / f"p{i}.mp3"); t += m["dur"] + GAP
    if golosa != {voice}:  # абзац ушёл в запасной голос — гид не склеивается разными голосами
        zapas = sorted(golosa - {voice})[0]
        (out / "zapas.txt").write_text(zapas)
        print(f"{den}: абзацы разными голосами {sorted(golosa)} — весь гид голосом {zapas}", flush=True)
        sys.exit(SMESHANO)
    lst = out / "list.txt"
    sil = out / "gap.mp3"
    subprocess.check_call(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", str(GAP), "-c:a", "libmp3lame", "-b:a", "48k", str(sil)])
    lst.write_text("".join(f"file '{p.name}'\n" + (f"file '{sil.name}'\n" if k < len(parts) - 1 else "") for k, p in enumerate(parts)))
    full = out / f"{den}.mp3"
    subprocess.check_call(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst), "-ar", "24000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", str(full)])
    lst.unlink(); sil.unlink()
    zvuk.gromkost(full)  # r713 п.91: одна громкость -16 LUFS (EBU R128), формат прежний — mp3 24 кГц моно 64k
    total = dur(full)
    (out / f"{den}.json").write_text(json.dumps({"den": den, "voice": voice, "rate": rate, "total": round(total, 2), "abzacy": segs}, ensure_ascii=False, indent=1))
    plohie = [s["i"] for s in segs if not polnyj(s["slov_golos"], s["slov_tekst"])]
    print(f"{den}: {total:.1f} с, абзацев {len(segs)}")
    if plohie:
        sys.exit(f"абзацы озвучены не полностью: {plohie}")

if __name__ == "__main__":
    # audiogid.py chislo <yaml>                       -> номера абзацев JSON-списком (для matrix)
    # audiogid.py abzac <yaml> <i> <голос> <темп> <папка>
    # audiogid.py skleika <yaml> <голос> <темп> <папка> [<день>]
    # audiogid.py klyuch <yaml> <i> <голос> <темп>   -> ключ кэша абзаца (Р784)
    # audiogid.py v_kesh <папка> <i> [<голос>]        -> true/false: абзац полный (и этим голосом), класть в кэш
    # audiogid.py zapas <голос>                       -> запасной голос того же языка (пусто — нет)
    cmd, *a = sys.argv[1:]
    if cmd == "chislo": print(json.dumps(list(range(len(abzacy(a[0])[1])))))
    elif cmd == "klyuch": print(klyuch(*a))
    elif cmd == "v_kesh": print("true" if v_kesh(*a) else "false")
    elif cmd == "zapas": print(ZAPAS.get(a[0], ""))
    elif cmd == "abzac": abzac(*a)
    elif cmd == "skleika": skleika(*a)
    else: sys.exit(f"неизвестная команда {cmd}")
