/**
 * Deterministyczny router intencji (spec §3, §47): proste zapisy zadań/notatek/przypomnień/pamięci
 * wykonujemy bez modelu językowego. Polecenia, których router nie rozumie, trafiają do planera LLM
 * (jeśli skonfigurowany) albo zwracamy uczciwą informację, że polecenie nie zostało zrozumiane.
 *
 * Router NIGDY nie ustala userId/workspaceId ani uprawnień — zwraca jedynie proponowane wywołania narzędzi.
 */
import type { ToolName } from "@vero/contracts";
import { normalizePl, parsePolishWhen, type ParseWhenOptions, type ParsedWhen } from "../time/polishDate.js";

export interface PlannedCall {
  tool: ToolName;
  input: Record<string, unknown>;
  /** Fragment wypowiedzi, z którego wynika wywołanie (do raportu). */
  source: string;
}

export interface RouterResult {
  calls: PlannedCall[];
  clarifications: string[];
  /** Fragmenty, których router nie rozpoznał. */
  unrecognized: string[];
  /** Użytkownik prosi o podsumowanie zapisanych rzeczy ("powiedz, co zapisałeś"). */
  wantsReport: boolean;
  /** "Nie zapisuj tego" — wyłącz pamięć dla tej rozmowy. */
  noMemoryRequested: boolean;
  greeting: boolean;
}

const VERBS = [
  "przypomnij", "zapisz", "zanotuj", "notuj", "dodaj", "utworz", "stworz", "zapamietaj", "usun", "zapomnij",
  "pokaz", "powiedz", "wyslij", "napisz", "zadzwon", "zaplanuj", "oznacz", "nie zapisuj", "przypominaj",
];
const VERB_ALT = VERBS.map((v) => v.replace(/\s+/g, "\\s+")).join("|");

/** Dzieli wypowiedź wieloczłonową na klauzule (indeksy zgodne z oryginałem). */
export function splitClauses(text: string): string[] {
  const norm = normalizePl(text);
  const cuts: number[] = [0];
  const re = new RegExp(
    `([.!?;]+\\s+)|(,\\s*(?:a\\s+|i\\s+|oraz\\s+|potem\\s+)?(?=(?:${VERB_ALT})(?:$|[\\s,.!?])))|(\\s+(?:i|oraz|a\\s+potem|potem|a\\s+takze|a)\\s+(?=(?:${VERB_ALT})(?:$|[\\s,.!?])))`,
    "g",
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm))) {
    cuts.push(m.index, m.index + m[0].length);
  }
  cuts.push(text.length);
  const parts: string[] = [];
  for (let i = 0; i < cuts.length; i += 2) {
    const s = text.slice(cuts[i]!, cuts[i + 1]!).trim().replace(/^[,;\s]+|[,;.!?\s]+$/g, "");
    if (s) parts.push(s);
  }
  return parts;
}

function capitalize(s: string): string {
  const t = s.trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
}

function stripLead(s: string, re: RegExp): string {
  const n = normalizePl(s);
  const m = re.exec(n);
  if (!m || m.index !== 0) return s.trim();
  return s.slice(m[0].length).trim();
}

const FILLER_LEAD = /^(?:[,:;\-–]\s*)?(?:ze\s+|zeby\s+|zebym\s+|zebys\s+|aby\s+|abym\s+|by\s+|bym\s+)?/;

function whenToDue(w: ParsedWhen): { at: string; timezone: string; all_day: boolean } | undefined {
  if (w.kind === "datetime") return { at: w.iso, timezone: w.timezone, all_day: false };
  if (w.kind === "date") return { at: w.iso, timezone: w.timezone, all_day: true };
  return undefined;
}

export function routeCommand(text: string, opts: ParseWhenOptions): RouterResult {
  const result: RouterResult = { calls: [], clarifications: [], unrecognized: [], wantsReport: false, noMemoryRequested: false, greeting: false };
  for (const clause of splitClauses(text)) {
    routeClause(clause, opts, result);
  }
  return result;
}

function routeClause(clause: string, opts: ParseWhenOptions, r: RouterResult): void {
  const n = normalizePl(clause);

  // Powitanie / zwrot do asystenta
  if (/^(czesc|hej|witaj|dzien dobry|dobry wieczor|siema|halo)(\s+\p{L}+)?$/u.test(n) || /^(vero|wero)$/.test(n)) {
    r.greeting = true;
    return;
  }
  const leadGreeting = /^(?:(?:czesc|hej|witaj|dzien dobry)\s+)?(?:vero|wero)[,\s]+/;
  if (leadGreeting.test(n)) {
    r.greeting = true;
    routeClause(clause.slice(leadGreeting.exec(n)![0].length), opts, r);
    return;
  }

  // "Nie zapisuj tego" — wyłączenie pamięci w tej rozmowie
  if (/^nie\s+(zapisuj|zapamietuj|zapamietywuj)/.test(n)) {
    r.noMemoryRequested = true;
    return;
  }

  // Raport: "powiedz, co zapisałeś", "co zapisałeś?"
  if (/^(powiedz|przeczytaj|podsumuj)?[,\s]*(mi\s+)?co\s+(zapisal|zrobil|utworzyl|dodal)/.test(n) || /^powiedz\s+mi\s+co\s+zapis/.test(n)) {
    r.wantsReport = true;
    return;
  }

  // Pamięć: odczyt
  if (/^co\s+(o\s+mnie\s+)?(pamietasz|zapamietal[ae]?s|wiesz\s+o\s+mnie)/.test(n) || /^co\s+ustalilismy/.test(n)) {
    const q = stripLead(clause, /^co\s+(o\s+mnie\s+)?(pamietasz|zapamietal[ae]?s|wiesz\s+o\s+mnie|ustalilismy)\s*(o\s+|w\s+sprawie\s+|z\s+)?/);
    r.calls.push({ tool: "retrieve_memory", input: { query: q.replace(/\?+$/, "").trim(), limit: 8 }, source: clause });
    return;
  }

  // Pamięć: usunięcie
  if (/^(usun|zapomnij|skasuj)\s+(informacje|info|wpis|to|ze|o)/.test(n) && !/zadani|notatk|przypomnieni/.test(n)) {
    const q = stripLead(clause, /^(usun|zapomnij|skasuj)\s+(informacje\s+|info\s+|wpis\s+)?(o\s+tym\s*,?\s*)?(ze\s+|o\s+)?/);
    if (!q || /^to$/.test(normalizePl(q))) {
      r.clarifications.push("Którą informację mam usunąć z pamięci?");
    } else {
      r.calls.push({ tool: "delete_memory", input: { query: q, mode: "delete" }, source: clause });
    }
    return;
  }

  // Pamięć: zapis
  if (/^zapamietaj/.test(n)) {
    const content = stripLead(clause, /^zapamietaj(\s+sobie)?[,:\s]*(ze\s+)?/);
    if (!content || /^to$/.test(normalizePl(content))) {
      r.clarifications.push("Co dokładnie mam zapamiętać?");
      return;
    }
    const pref = /^(wole|lubie|nie\s+lubie|preferuje|chce\s+zeby|zawsze|nigdy)/.test(normalizePl(content));
    r.calls.push({
      tool: "propose_memory",
      input: { content: capitalize(content), layer: pref ? "preference" : "fact", category: pref ? "preferencje" : "general", explicit: true },
      source: clause,
    });
    return;
  }

  // Przypomnienie
  if (/^(przypomnij|przypominaj)(\s+mi)?/.test(n)) {
    const { when, rest } = parsePolishWhen(clause, opts);
    let title = stripLead(rest, /^(przypomnij|przypominaj)(\s+mi)?\s*/);
    title = stripLead(title, FILLER_LEAD);
    const anaphora = !title || /^(o\s+)?(tym|tej\s+sprawie|to)$/.test(normalizePl(title));
    if (anaphora) {
      // "Zapisz pomysł X, przypomnij mi jutro o 10" — przypomnienie dotyczy obiektu z tego samego polecenia
      const prev = [...r.calls].reverse().find((c) => c.tool === "create_note" || c.tool === "create_task");
      if (!prev) {
        r.clarifications.push("O czym mam przypomnieć?");
        return;
      }
      title = `Wróć do: ${String(prev.input.title)}`;
    }
    if (!when) {
      r.clarifications.push(`Kiedy mam przypomnieć: „${title}”?`);
      return;
    }
    if (when.kind === "ambiguous") {
      r.clarifications.push(when.question);
      return;
    }
    let remindAt = when.iso;
    if (when.kind === "date") {
      const pref = opts.morningTime;
      if (!pref) {
        r.clarifications.push(`O której godzinie mam przypomnieć: „${title}”?`);
        return;
      }
      const [h, m] = pref.split(":");
      remindAt = when.iso.replace(/T00:00:00/, `T${h!.padStart(2, "0")}:${m!.padStart(2, "0")}:00`);
    }
    const recurrence = /codziennie|kazdego\s+dnia/.test(n) ? "daily" : /co\s+tydzien|kazdego\s+tygodnia/.test(n) ? "weekly" : undefined;
    r.calls.push({
      tool: "create_reminder",
      input: { title: capitalize(title), remind_at: remindAt, timezone: when.timezone, kind: recurrence ? "recurring" : "time", ...(recurrence ? { recurrence } : {}) },
      source: clause,
    });
    return;
  }

  // Zadanie
  if (/^(dodaj|utworz|stworz|zaplanuj)\s+(nowe\s+)?zadanie/.test(n) || /^zadanie[:\s]/.test(n) || /^(dodaj\s+do\s+(listy\s+)?zadan)/.test(n)) {
    const { when, rest } = parsePolishWhen(clause, opts);
    let title = stripLead(rest, /^((dodaj|utworz|stworz|zaplanuj)\s+(nowe\s+)?zadanie|zadanie|dodaj\s+do\s+(listy\s+)?zadan)\s*/);
    title = stripLead(title, /^(?:[,:;\-–]\s*)?(?:ze\s+|zeby\s+|aby\s+)?/);
    if (!title) {
      r.clarifications.push("Jak ma brzmieć zadanie?");
      return;
    }
    if (when?.kind === "ambiguous") {
      r.clarifications.push(when.question);
      return;
    }
    const priority = /pilne|pilnie|wazne|priorytet/.test(n) ? 1 : 3;
    r.calls.push({
      tool: "create_task",
      input: { title: capitalize(title.replace(/\s*,?\s*(pilne|pilnie)$/i, "")), priority, ...(when ? { due: whenToDue(when) } : {}) },
      source: clause,
    });
    return;
  }

  // Notatka / pomysł
  if (/^(zapisz|zanotuj|notuj|notatka|dodaj\s+notatke|utworz\s+notatke|nowa\s+notatka)/.test(n)) {
    const isIdea = /^(zapisz|zanotuj|dodaj)\s+(moj\s+|nowy\s+)?pomysl/.test(n) || /^pomysl/.test(n);
    let content = stripLead(clause, /^(zapisz|zanotuj|notuj|dodaj|utworz|nowa)\s*(notatke|notatka|w\s+notatkach|sobie)?\s*(moj\s+|nowy\s+)?/);
    content = stripLead(content, /^(?:[,:;\-–]\s*)?(?:ze\s+)?/);
    if (isIdea) content = content.replace(/^pomys[lł]\s*[:,-]?\s*/i, "");
    const contentNorm = normalizePl(content);
    if (!content || contentNorm === "to" || contentNorm === "notatke") {
      r.clarifications.push(isIdea ? "Jaki pomysł mam zapisać?" : "Co mam zapisać w notatce?");
      return;
    }
    const title = isIdea ? capitalize(`Pomysł ${content}`.slice(0, 120)) : capitalize(content.split(/[.!?\n]/)[0]!.slice(0, 120));
    r.calls.push({
      tool: "create_note",
      input: { title, body: capitalize(content), source_text: clause, mode: "exact", is_idea: isIdea, tags: isIdea ? ["pomysł"] : [] },
      source: clause,
    });
    return;
  }

  // Plan dnia / lista zadań
  if (/^(pokaz|jakie|co)\s+(mam\s+)?(plan|zadania|na\s+dzis|dzis|jutro|na\s+jutro|w\s+planie)/.test(n) || /plan\s+dnia/.test(n)) {
    const tomorrow = /jutr/.test(n);
    const date = new Date(opts.now.getTime() + (tomorrow ? 86_400_000 : 0));
    const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: opts.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    r.calls.push({ tool: "get_day_plan", input: { date: ymd }, source: clause });
    return;
  }

  // E-mail (wymaga integracji — A06)
  if (/^(wyslij|napisz)\s+(maila|mail|e-?maila|wiadomosc\s+e-?mail)/.test(n)) {
    const addr = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(clause)?.[0];
    if (!addr) {
      r.clarifications.push("Na jaki dokładnie adres e-mail mam przygotować wiadomość?");
      return;
    }
    const body = clause.slice(clause.indexOf(addr) + addr.length).replace(/^[\s,:-]*(ze|o\s+tym\s+ze|z\s+trescia)?\s*/i, "").trim();
    r.calls.push({
      tool: "send_email",
      input: { to: [addr], subject: capitalize(body.slice(0, 60) || "Wiadomość"), body: capitalize(body || "(pusta treść)") },
      source: clause,
    });
    return;
  }

  // Telefon / SMS — tylko otwarcie systemowego ekranu (nigdy "wysłano")
  const phone = /(\+?\d[\d\s-]{6,}\d)/.exec(clause)?.[1]?.replace(/[\s-]/g, "");
  if (/^zadzwon/.test(n)) {
    if (!phone) { r.clarifications.push("Podaj numer telefonu — kontakty z telefonu wymagają osobnej zgody (V1)."); return; }
    r.calls.push({ tool: "device_action", input: { action: "dial", target: phone }, source: clause });
    return;
  }
  if (/^(wyslij|napisz)\s+(sms|smsa|esemesa)/.test(n)) {
    if (!phone) { r.clarifications.push("Podaj numer telefonu odbiorcy SMS."); return; }
    const body = clause.slice(clause.indexOf(phone.slice(-4)) + 4).replace(/^[\s,:-]*(ze|z\s+trescia)?\s*/i, "").trim();
    r.calls.push({ tool: "device_action", input: { action: "compose_sms", target: phone, body }, source: clause });
    return;
  }

  r.unrecognized.push(clause);
}
