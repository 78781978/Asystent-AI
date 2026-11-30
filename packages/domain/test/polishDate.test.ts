import { describe, expect, it } from "vitest";
import { parsePolishWhen, formatPolishDateTime } from "../src/index.js";

// 2026-11-30 to poniedziałek; 12:00 czasu warszawskiego (CET, +01:00)
const now = new Date("2026-11-30T11:00:00Z");
const tz = "Europe/Warsaw";
const p = (t: string, extra: Partial<Parameters<typeof parsePolishWhen>[1]> = {}) => parsePolishWhen(t, { now, timezone: tz, ...extra });

describe("parsePolishWhen", () => {
  it("A01: jutro o 10 — lokalna strefa, bez konsumowania 'o księgowej'", () => {
    const r = p("Przypomnij mi jutro o 10 o księgowej");
    expect(r.when).toMatchObject({ kind: "datetime", iso: "2026-12-01T10:00:00+01:00", timezone: tz });
    expect(r.rest).toBe("Przypomnij mi o księgowej");
  });

  it("godzina z minutami (kropka i dwukropek)", () => {
    expect(p("jutro o 10:30").when).toMatchObject({ iso: "2026-12-01T10:30:00+01:00" });
    expect(p("jutro o 10.30").when).toMatchObject({ iso: "2026-12-01T10:30:00+01:00" });
    expect(p("jutro o godzinie 17").when).toMatchObject({ iso: "2026-12-01T17:00:00+01:00" });
  });

  it("dzień tygodnia bez godziny = data całodniowa (deadline)", () => {
    const r = p("na piątek");
    expect(r.when).toMatchObject({ kind: "date", date: "2026-12-04", allDay: true });
  });

  it("ten sam dzień tygodnia oznacza następny tydzień", () => {
    expect(p("w poniedziałek").when).toMatchObject({ kind: "date", date: "2026-12-07" });
  });

  it("dopełniacz: do piątku", () => {
    expect(p("do piątku").when).toMatchObject({ kind: "date", date: "2026-12-04" });
  });

  it("relatywnie: za 2 godziny, za pół godziny, za tydzień, za 3 dni", () => {
    expect(p("za 2 godziny").when).toMatchObject({ kind: "datetime", iso: "2026-11-30T14:00:00+01:00" });
    expect(p("za pół godziny").when).toMatchObject({ iso: "2026-11-30T12:30:00+01:00" });
    expect(p("za tydzień").when).toMatchObject({ kind: "date", date: "2026-12-07" });
    expect(p("za trzy dni o 9").when).toMatchObject({ kind: "datetime", iso: "2026-12-03T09:00:00+01:00" });
  });

  it("jutro rano bez preferencji = pytanie; z preferencją = godzina z preferencji", () => {
    expect(p("jutro rano").when).toMatchObject({ kind: "ambiguous", reason: "part_of_day_without_time" });
    const r = p("jutro rano", { morningTime: "08:15" });
    expect(r.when).toMatchObject({ kind: "datetime", iso: "2026-12-01T08:15:00+01:00" });
  });

  it("godziny 1–6 bez kwalifikatora są niejednoznaczne", () => {
    expect(p("jutro o 3").when).toMatchObject({ kind: "ambiguous", reason: "hour_am_pm" });
    expect(p("jutro o 3 po południu").when).toMatchObject({ iso: "2026-12-01T15:00:00+01:00" });
    expect(p("jutro o 7 wieczorem").when).toMatchObject({ iso: "2026-12-01T19:00:00+01:00" });
    expect(p("jutro o 6 rano").when).toMatchObject({ iso: "2026-12-01T06:00:00+01:00" });
  });

  it("liczebniki porządkowe", () => {
    expect(p("jutro o dziesiątej").when).toMatchObject({ iso: "2026-12-01T10:00:00+01:00" });
    expect(p("pojutrze o dwudziestej pierwszej").when).toMatchObject({ iso: "2026-12-02T21:00:00+01:00" });
    expect(p("jutro o ósmej trzydzieści").when).toMatchObject({ iso: "2026-12-01T08:30:00+01:00" });
  });

  it("sama godzina, która już minęła dziś => jutro (z adnotacją)", () => {
    const r = p("o 10");
    expect(r.when).toMatchObject({ kind: "datetime", iso: "2026-12-01T10:00:00+01:00" });
    expect(r.when && "assumptions" in r.when ? r.when.assumptions.length : 0).toBe(1);
  });

  it("dziś o godzinie, która minęła => pytanie (nie zgadujemy przeszłości)", () => {
    expect(p("dziś o 8").when).toMatchObject({ kind: "ambiguous", reason: "in_past" });
  });

  it("daty nazwane i liczbowe", () => {
    expect(p("15 grudnia o 9:30").when).toMatchObject({ iso: "2026-12-15T09:30:00+01:00" });
    expect(p("15.12 o 9").when).toMatchObject({ iso: "2026-12-15T09:00:00+01:00" });
    expect(p("2027-01-05").when).toMatchObject({ kind: "date", date: "2027-01-05" });
    expect(p("3 stycznia").when).toMatchObject({ date: "2027-01-03" }); // przeszła data w tym roku => przyszły rok
  });

  it("DST: zmiana czasu na letni (29.03.2026) daje offset +02:00", () => {
    const sat = new Date("2026-03-28T10:00:00Z");
    const r = parsePolishWhen("jutro o 10", { now: sat, timezone: tz });
    expect(r.when).toMatchObject({ iso: "2026-03-29T10:00:00+02:00" });
    const gap = parsePolishWhen("jutro o 2:30 w nocy", { now: sat, timezone: tz });
    // 02:30 nie istnieje tego dnia — wynik musi być poprawnym czasem po przesunięciu
    expect(gap.when?.kind).toBe("datetime");
    expect(gap.when && gap.when.kind === "datetime" ? gap.when.iso : "").toMatch(/^2026-03-29T03:30:00\+02:00$/);
  });

  it("inna strefa (podróże): America/New_York", () => {
    const r = parsePolishWhen("jutro o 10", { now, timezone: "America/New_York" });
    expect(r.when).toMatchObject({ iso: "2026-12-01T10:00:00-05:00", timezone: "America/New_York" });
  });

  it("brak wyrażenia czasu", () => {
    expect(p("kup mleko").when).toBeNull();
  });

  it("formatowanie potwierdzenia po polsku", () => {
    expect(formatPolishDateTime("2026-12-01T10:00:00+01:00", tz, now)).toBe("jutro, wtorek 1 grudnia, 10:00");
  });
});
