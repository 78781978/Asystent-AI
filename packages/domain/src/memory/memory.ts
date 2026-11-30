/**
 * Reguły pamięci (spec §5, §35): klasyfikacja wrażliwości, ranking hybrydowy, wykrywanie sprzeczności.
 */
import { normalizePl } from "../time/polishDate.js";

export type SensitivityVerdict =
  | { kind: "ok" }
  | { kind: "sensitive"; category: string }
  | { kind: "forbidden_secret"; category: string };

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(haslo|hasla|password|pin|kod\s+pin|seed\s*phrase|fraza\s+odzyskiwania|klucz\s+prywatny|private\s+key|cvv|cvc)\b/, "sekret"],
  [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, "numer_karty"],
  [/\b[a-z]{2}\d{2}(?:\s?\d{4}){6}\b/, "numer_konta"],
  [/\b\d{26}\b/, "numer_konta"],
];
const SENSITIVE_PATTERNS: Array<[RegExp, string]> = [
  [/\b(choroba|choruje|diagnoz|lek(i|ow|ami)?|dawk|ciaz|depresj|terapi|zdrowi|szpital|cukrzyc|nowotw)/, "zdrowie"],
  [/\b(religi|wyznani|katolik|muzulman|zyd|ateist)/, "religia"],
  [/\b(orientacj|gej|lesbijk|biseksual|transplciow)/, "orientacja"],
  [/\b(partii|poglady\s+polityczne|glosuje\s+na)/, "polityka"],
  [/\b(zwiazek\s+zawodowy|zwiazku\s+zawodowym)/, "zwiazki_zawodowe"],
  [/\b(pesel|nr\s+dowodu|numer\s+dowodu|paszport)/, "identyfikator"],
  [/\b(karaln|wyrok|skazan)/, "karalnosc"],
];

export function classifyMemorySensitivity(content: string): SensitivityVerdict {
  const n = normalizePl(content);
  for (const [re, cat] of SECRET_PATTERNS) if (re.test(n)) return { kind: "forbidden_secret", category: cat };
  for (const [re, cat] of SENSITIVE_PATTERNS) if (re.test(n)) return { kind: "sensitive", category: cat };
  return { kind: "ok" };
}

export interface RankableMemory {
  id: string;
  textScore: number; // 0..1 (FTS/trigram, znormalizowane)
  vectorScore?: number | null; // 0..1 (cosine) gdy dostępne embeddingi
  updatedAt: Date;
  confidence: number; // 0..1
  status: "proposed" | "confirmed" | "archived" | "deleted";
}

/** Ranking: trafność (tekst/wektor) + aktualność + pewność. Rekordy archived/deleted nigdy nie trafiają do kontekstu. */
export function rankMemories<T extends RankableMemory>(items: T[], now: Date, limit: number): Array<T & { score: number }> {
  const halfLifeDays = 180;
  return items
    .filter((m) => m.status === "confirmed" || m.status === "proposed")
    .map((m) => {
      const ageDays = Math.max(0, (now.getTime() - m.updatedAt.getTime()) / 86_400_000);
      const recency = Math.pow(0.5, ageDays / halfLifeDays);
      const relevance = m.vectorScore != null ? 0.5 * m.textScore + 0.5 * m.vectorScore : m.textScore;
      const statusPenalty = m.status === "proposed" ? 0.8 : 1;
      const score = (0.65 * relevance + 0.2 * recency + 0.15 * m.confidence) * statusPenalty;
      return { ...m, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Maksymalna liczba znaków pamięci przekazywanych do głosu — tylko potrzebny fragment (spec §5). */
export const MEMORY_CONTEXT_CHAR_BUDGET = 1200;

export function buildMemoryContext(items: Array<{ content: string }>, budget = MEMORY_CONTEXT_CHAR_BUDGET): string {
  const out: string[] = [];
  let used = 0;
  for (const m of items) {
    const line = `- ${m.content}`;
    if (used + line.length > budget) break;
    out.push(line);
    used += line.length + 1;
  }
  return out.join("\n");
}

/**
 * Prosta heurystyka sprzeczności: ta sama kategoria preferencji, różna treść, ale wspólny temat.
 * Zwraca true, gdy nowa informacja może zastąpić istniejącą — wtedy prosimy o potwierdzenie.
 */
export function looksLikeContradiction(existing: string, incoming: string): boolean {
  const a = tokens(existing);
  const b = tokens(incoming);
  if (!a.size || !b.size) return false;
  const shared = [...a].filter((t) => b.has(t)).length;
  const jaccard = shared / new Set([...a, ...b]).size;
  const negA = /\bnie\b/.test(normalizePl(existing));
  const negB = /\bnie\b/.test(normalizePl(incoming));
  return normalizePl(existing) !== normalizePl(incoming) && (jaccard >= 0.5 || (jaccard >= 0.3 && negA !== negB));
}

function tokens(s: string): Set<string> {
  return new Set(
    normalizePl(s)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2 && !["ze", "sie", "jest", "mam", "moj", "moja", "dla", "oraz"].includes(t)),
  );
}
