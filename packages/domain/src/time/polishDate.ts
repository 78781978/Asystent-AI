/**
 * Deterministyczny parser polskich wyrażeń czasu ("jutro o 10", "w piątek", "za 2 godziny", "15 grudnia o 9:30").
 * Zasady (spec §8, §9, Załącznik A):
 *  - zawsze liczymy w strefie IANA użytkownika (zaufanej, z profilu/urządzenia), wynik ISO z offsetem;
 *  - niejasne pory ("jutro rano") rozstrzygamy tylko jawną preferencją, w przeciwnym razie zwracamy "ambiguous";
 *  - godziny 1–6 bez kwalifikatora (rano/wieczorem) są niejednoznaczne;
 *  - nie zgadujemy przeszłych terminów.
 */
import { DateTime } from "luxon";

export interface ParseWhenOptions {
  now: Date;
  timezone: string;
  /** Jawna preferencja użytkownika dla "rano", format HH:mm */
  morningTime?: string | null;
  /** Jawna preferencja dla "wieczorem", format HH:mm */
  eveningTime?: string | null;
  afternoonTime?: string | null;
}

export type ParsedWhen =
  | { kind: "datetime"; iso: string; timezone: string; allDay: false; matched: string[]; assumptions: string[] }
  | { kind: "date"; date: string; iso: string; timezone: string; allDay: true; matched: string[]; assumptions: string[] }
  | { kind: "ambiguous"; reason: "part_of_day_without_time" | "hour_am_pm" | "in_past"; question: string; matched: string[] };

export interface ParseWhenResult {
  when: ParsedWhen | null;
  /** Tekst po usunięciu fraz czasowych (do wyciągnięcia tytułu). */
  rest: string;
}

const DIACRITICS: Record<string, string> = { ą: "a", ć: "c", ę: "e", ł: "l", ń: "n", ó: "o", ś: "s", ź: "z", ż: "z" };

/** Małe litery bez polskich znaków; długość zachowana 1:1 (indeksy zgodne z oryginałem). */
export function normalizePl(text: string): string {
  let out = "";
  for (const ch of text) {
    const lower = ch.toLowerCase();
    const mapped = DIACRITICS[lower] ?? lower;
    out += mapped.length === ch.length ? mapped : ch; // bezpiecznik długości
  }
  return out;
}

const WEEKDAYS: Array<[RegExp, number]> = [
  [/^poniedzial(ek|ku)$/, 1],
  [/^wtor(ek|ku)$/, 2],
  [/^srod(e|a|y)$/, 3],
  [/^czwart(ek|ku)$/, 4],
  [/^piat(ek|ku)$/, 5],
  [/^sobot(e|a|y)$/, 6],
  [/^niedziel(e|a|i)$/, 7],
];

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "wrzesnia", "pazdziernika", "listopada", "grudnia"];

const ORDINAL_HOURS: Record<string, number> = {
  pierwszej: 1, drugiej: 2, trzeciej: 3, czwartej: 4, piatej: 5, szostej: 6, siodmej: 7, osmej: 8,
  dziewiatej: 9, dziesiatej: 10, jedenastej: 11, dwunastej: 12, trzynastej: 13, czternastej: 14,
  pietnastej: 15, szesnastej: 16, siedemnastej: 17, osiemnastej: 18, dziewietnastej: 19, dwudziestej: 20,
  "dwudziestej pierwszej": 21, "dwudziestej drugiej": 22, "dwudziestej trzeciej": 23,
};

const NUMBER_WORDS: Record<string, number> = {
  jeden: 1, jedna: 1, jedno: 1, dwa: 2, dwie: 2, trzy: 3, cztery: 4, piec: 5, szesc: 6, siedem: 7, osiem: 8, dziewiec: 9, dziesiec: 10,
};

const END = "(?=$|[\\s,.!?;:])";
const START = "(?:^|(?<=[\\s,.!?;:(]))";

interface Span { start: number; end: number }

function parseHHmm(v: string | null | undefined): { hour: number; minute: number } | null {
  if (!v) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(v);
  if (!m) return null;
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

function toNumber(token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  return NUMBER_WORDS[token] ?? null;
}

export function parsePolishWhen(text: string, opts: ParseWhenOptions): ParseWhenResult {
  const norm = normalizePl(text);
  const now = DateTime.fromJSDate(opts.now, { zone: opts.timezone });
  if (!now.isValid) throw new Error(`Invalid timezone: ${opts.timezone}`);

  const spans: Span[] = [];
  const matched: string[] = [];
  const assumptions: string[] = [];
  const take = (m: RegExpExecArray) => {
    spans.push({ start: m.index, end: m.index + m[0].length });
    matched.push(text.slice(m.index, m.index + m[0].length).trim());
  };

  // --- 1. Relatywne przesunięcia ("za 2 godziny", "za tydzień", "za pół godziny") -------------
  let relative: DateTime | null = null;
  let relativeIsDateOnly = false;
  const rel = new RegExp(`${START}za\\s+(pol|\\d+|jeden|jedna|jedno|dwa|dwie|trzy|cztery|piec|szesc|siedem|osiem|dziewiec|dziesiec)?\\s*(minut[ey]?|godzin[ey]?|dni|dzien|tydzien|tygodnie|tygodni|miesiac|miesiace|miesiecy)${END}`).exec(norm);
  if (rel) {
    const unit = rel[2]!;
    const qtyToken = rel[1];
    let qty = qtyToken === undefined ? 1 : qtyToken === "pol" ? 0.5 : toNumber(qtyToken) ?? 1;
    if (unit.startsWith("minut")) relative = now.plus({ minutes: qty });
    else if (unit.startsWith("godzin")) relative = now.plus({ minutes: Math.round(qty * 60) });
    else if (unit === "dni" || unit === "dzien") { relative = now.plus({ days: Math.round(qty) }); relativeIsDateOnly = true; }
    else if (unit.startsWith("tydz") || unit.startsWith("tygod")) { qty = Math.round(qty); relative = now.plus({ weeks: qty }); relativeIsDateOnly = true; }
    else { relative = now.plus({ months: Math.round(qty) }); relativeIsDateOnly = true; }
    take(rel);
  }

  // --- 2. Godzina -------------------------------------------------------------------------
  let hour: number | null = null;
  let minute = 0;
  let qualifier: string | null = null;
  let partOfDay: "rano" | "wieczorem" | "po_poludniu" | null = null;

  const timeRe = new RegExp(
    `${START}(?:o|na|od)\\s+(?:godz(?:inie|\\.)?\\s+)?(\\d{1,2})(?:(?::|\\.)(\\d{2}))?(?!\\d)(?:\\s+(rano|rankiem|wieczorem|wieczor|po\\s+poludniu|w\\s+nocy|w\\s+poludnie))?${END}`,
  );
  const ordRe = new RegExp(
    `${START}o\\s+(?:godzinie\\s+)?(dwudziestej\\s+(?:pierwszej|drugiej|trzeciej)|pierwszej|drugiej|trzeciej|czwartej|piatej|szostej|siodmej|osmej|dziewiatej|dziesiatej|jedenastej|dwunastej|trzynastej|czternastej|pietnastej|szesnastej|siedemnastej|osiemnastej|dziewietnastej|dwudziestej)(?:\\s+(trzydziesci|pietnascie|czterdziesci\\s+piec))?(?:\\s+(rano|rankiem|wieczorem|po\\s+poludniu|w\\s+nocy))?${END}`,
  );
  let tm = timeRe.exec(norm);
  // "na 5" bez minut/„godz” traktujemy jako godzinę wyłącznie dla przyimka "o"
  if (tm && /^(?:na|od)\s+\d{1,2}$/.test(tm[0].trim()) && !tm[2]) tm = null;
  if (tm) {
    hour = Number(tm[1]);
    minute = tm[2] ? Number(tm[2]) : 0;
    qualifier = tm[3] ?? null;
    take(tm);
  } else {
    const om = ordRe.exec(norm);
    if (om) {
      hour = ORDINAL_HOURS[om[1]!.replace(/\s+/g, " ")] ?? null;
      const mw = om[2]?.replace(/\s+/g, " ");
      minute = mw === "trzydziesci" ? 30 : mw === "pietnascie" ? 15 : mw === "czterdziesci piec" ? 45 : 0;
      qualifier = om[3] ?? null;
      take(om);
    }
  }
  const noon = new RegExp(`${START}(?:w\\s+)?poludnie${END}`).exec(norm);
  if (hour === null && noon) { hour = 12; minute = 0; take(noon); }
  const midnight = new RegExp(`${START}o\\s+polnocy${END}`).exec(norm);
  if (hour === null && midnight) { hour = 0; minute = 0; take(midnight); }

  if (hour !== null && (hour > 23 || minute > 59)) {
    hour = null;
  }

  if (hour !== null && qualifier) {
    const q = qualifier.replace(/\s+/g, " ");
    if ((q === "wieczorem" || q === "wieczor" || q === "po poludniu") && hour < 12) hour += 12;
    if (q === "w nocy" && hour === 12) hour = 0;
    if ((q === "rano" || q === "rankiem") && hour === 12) hour = 0;
  }

  if (hour === null) {
    const pod = new RegExp(`${START}(rano|rankiem|z\\s+rana|wieczorem|wieczor|po\\s+poludniu)${END}`).exec(norm);
    if (pod) {
      const v = pod[1]!.replace(/\s+/g, " ");
      partOfDay = v === "wieczorem" || v === "wieczor" ? "wieczorem" : v === "po poludniu" ? "po_poludniu" : "rano";
      take(pod);
    }
  }

  // --- 3. Dzień ---------------------------------------------------------------------------
  let day: DateTime | null = null;
  const dayWord = new RegExp(`${START}(?:na\\s+|do\\s+)?(dzis|dzisiaj|jutro|pojutrze)${END}`).exec(norm);
  if (dayWord) {
    const w = dayWord[1]!;
    day = now.startOf("day").plus({ days: w === "jutro" ? 1 : w === "pojutrze" ? 2 : 0 });
    take(dayWord);
  }
  if (!day) {
    const wd = new RegExp(`${START}(?:(?:w|we|na|do|od)\\s+)?(?:(najblizsz[ya]|przyszl[ya]|kolejn[ya])\\s+)?(poniedzialek|poniedzialku|wtorek|wtorku|srode|sroda|srody|czwartek|czwartku|piatek|piatku|sobote|sobota|soboty|niedziele|niedziela|niedzieli)${END}`).exec(norm);
    if (wd) {
      const target = WEEKDAYS.find(([re]) => re.test(wd[2]!))?.[1];
      if (target) {
        let diff = (target - now.weekday + 7) % 7;
        if (diff === 0) diff = 7; // "w piątek" w piątek = za tydzień
        if (wd[1]?.startsWith("przyszl") && diff < 7 && now.weekday < target) {
          assumptions.push("„przyszły” zinterpretowano jako najbliższy dzień tygodnia");
        }
        day = now.startOf("day").plus({ days: diff });
        take(wd);
      }
    }
  }
  if (!day) {
    const iso = new RegExp(`${START}(\\d{4})-(\\d{2})-(\\d{2})${END}`).exec(norm);
    if (iso) {
      const d = DateTime.fromObject({ year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) }, { zone: opts.timezone });
      if (d.isValid) { day = d; take(iso); }
    }
  }
  if (!day) {
    const named = new RegExp(`${START}(\\d{1,2})\\s+(${MONTHS.join("|")})(?:\\s+(\\d{4}))?${END}`).exec(norm);
    if (named) {
      const month = MONTHS.indexOf(named[2]!) + 1;
      let d = DateTime.fromObject({ year: named[3] ? Number(named[3]) : now.year, month, day: Number(named[1]) }, { zone: opts.timezone });
      if (d.isValid && !named[3] && d < now.startOf("day")) d = d.plus({ years: 1 });
      if (d.isValid) { day = d; take(named); }
    }
  }
  if (!day) {
    // 15.12 / 15.12.2026 / 15/12 — tylko gdy nie jest to godzina ("o 10.30" zostało już skonsumowane)
    const dm = new RegExp(`${START}(\\d{1,2})[./](\\d{1,2})(?:[./](\\d{2,4}))?${END}`).exec(blank(norm, spans));
    if (dm) {
      const yearRaw = dm[3] ? Number(dm[3]) : null;
      const year = yearRaw === null ? now.year : yearRaw < 100 ? 2000 + yearRaw : yearRaw;
      let d = DateTime.fromObject({ year, month: Number(dm[2]), day: Number(dm[1]) }, { zone: opts.timezone });
      if (d.isValid && yearRaw === null && d < now.startOf("day")) d = d.plus({ years: 1 });
      if (d.isValid) { day = d; take(dm); }
    }
  }

  const rest = cleanupRest(text, spans);

  // --- 4. Złożenie wyniku -------------------------------------------------------------------
  if (relative && !relativeIsDateOnly) {
    return { when: { kind: "datetime", iso: iso(relative), timezone: opts.timezone, allDay: false, matched, assumptions }, rest };
  }
  if (relative && relativeIsDateOnly && !day) day = relative.startOf("day");

  if (partOfDay && hour === null) {
    const pref = partOfDay === "rano" ? parseHHmm(opts.morningTime) : partOfDay === "wieczorem" ? parseHHmm(opts.eveningTime) : parseHHmm(opts.afternoonTime);
    if (!pref) {
      const label = partOfDay === "rano" ? "rano" : partOfDay === "wieczorem" ? "wieczorem" : "po południu";
      return {
        when: { kind: "ambiguous", reason: "part_of_day_without_time", question: `O której godzinie dokładnie (${label})?`, matched },
        rest,
      };
    }
    hour = pref.hour;
    minute = pref.minute;
    assumptions.push(`„${partOfDay === "po_poludniu" ? "po południu" : partOfDay}” = ${String(pref.hour).padStart(2, "0")}:${String(pref.minute).padStart(2, "0")} (Twoja preferencja)`);
  }

  if (hour !== null && hour >= 1 && hour <= 6 && !qualifier && !partOfDay && !assumptions.some((a) => a.includes("preferencja"))) {
    return {
      when: { kind: "ambiguous", reason: "hour_am_pm", question: `Chodzi o ${hour}:${String(minute).padStart(2, "0")} rano czy ${hour + 12}:${String(minute).padStart(2, "0")}?`, matched },
      rest,
    };
  }

  if (hour !== null) {
    let dt: DateTime;
    if (day) {
      dt = day.set({ hour, minute, second: 0, millisecond: 0 });
    } else {
      dt = now.set({ hour, minute, second: 0, millisecond: 0 });
      if (dt <= now) {
        dt = dt.plus({ days: 1 });
        assumptions.push("godzina już minęła dziś — przyjęto jutro");
      }
    }
    if (dt <= now) {
      return { when: { kind: "ambiguous", reason: "in_past", question: "Ten termin już minął. Na kiedy go ustawić?", matched }, rest };
    }
    return { when: { kind: "datetime", iso: iso(dt), timezone: opts.timezone, allDay: false, matched, assumptions }, rest };
  }

  if (day) {
    const start = day.startOf("day");
    return {
      when: { kind: "date", date: start.toISODate()!, iso: iso(start), timezone: opts.timezone, allDay: true, matched, assumptions },
      rest,
    };
  }
  return { when: null, rest };
}

function iso(dt: DateTime): string {
  return dt.toISO({ suppressMilliseconds: true })!;
}

function blank(s: string, spans: Span[]): string {
  let out = s;
  for (const sp of spans) out = out.slice(0, sp.start) + " ".repeat(sp.end - sp.start) + out.slice(sp.end);
  return out;
}

function cleanupRest(original: string, spans: Span[]): string {
  return blank(original, spans).replace(/\s+([,.!?;:])/g, "$1").replace(/\s{2,}/g, " ").replace(/^[\s,;:.-]+|[\s,;:-]+$/g, "").trim();
}

/** Formatowanie terminu po polsku do potwierdzeń ("jutro, wtorek 1 grudnia, 10:00"). */
export function formatPolishDateTime(isoString: string, timezone: string, now: Date, allDay = false): string {
  const dt = DateTime.fromISO(isoString, { zone: timezone }).setLocale("pl");
  const today = DateTime.fromJSDate(now, { zone: timezone }).startOf("day");
  const diff = Math.round(dt.startOf("day").diff(today, "days").days);
  const rel = diff === 0 ? "dziś" : diff === 1 ? "jutro" : diff === 2 ? "pojutrze" : null;
  const datePart = dt.toFormat("cccc d MMMM");
  const timePart = allDay ? "" : `, ${dt.toFormat("HH:mm")}`;
  return `${rel ? `${rel}, ` : ""}${datePart}${timePart}`;
}
