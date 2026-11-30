import { describe, expect, it } from "vitest";
import { routeCommand, splitClauses } from "../src/index.js";

const now = new Date("2026-11-30T11:00:00Z");
const opts = { now, timezone: "Europe/Warsaw" };

describe("splitClauses", () => {
  it("dzieli polecenia wieloczłonowe", () => {
    expect(splitClauses("Cześć VERO. Zapisz pomysł na nowy projekt, przypomnij mi jutro o 10 i powiedz, co zapisałeś")).toEqual([
      "Cześć VERO",
      "Zapisz pomysł na nowy projekt",
      "przypomnij mi jutro o 10",
      "powiedz, co zapisałeś",
    ]);
  });
  it("nie dzieli na 'i' wewnątrz treści", () => {
    expect(splitClauses("Zapisz, że klient chce czerwone i niebieskie kwiaty")).toHaveLength(1);
  });
});

describe("routeCommand", () => {
  it("demo PL (§60.7): notatka + przypomnienie + raport", () => {
    const r = routeCommand("Cześć VERO. Zapisz pomysł na nowy projekt, przypomnij mi jutro o 10 i powiedz, co zapisałeś", opts);
    expect(r.greeting).toBe(true);
    expect(r.wantsReport).toBe(true);
    expect(r.calls.map((c) => c.tool)).toEqual(["create_note", "create_reminder"]);
    expect(r.calls[0]!.input).toMatchObject({ is_idea: true, title: "Pomysł na nowy projekt" });
    expect(r.calls[1]!.input).toMatchObject({ title: "Wróć do: Pomysł na nowy projekt", remind_at: "2026-12-01T10:00:00+01:00" });
  });

  it("A01: przypomnienie z datą i treścią", () => {
    const r = routeCommand("Przypomnij mi jutro o 10 o księgowej", opts);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]).toMatchObject({ tool: "create_reminder", input: { title: "O księgowej", remind_at: "2026-12-01T10:00:00+01:00", timezone: "Europe/Warsaw" } });
  });

  it("przykład §3: notatka + przypomnienie 'żebym poprosiła'", () => {
    const r = routeCommand("Zapisz, że klient chce maszynę z sześcioma komorami. Przypomnij mi jutro o 10, żebym poprosiła fabrykę o wycenę", opts);
    expect(r.calls.map((c) => c.tool)).toEqual(["create_note", "create_reminder"]);
    expect(r.calls[0]!.input).toMatchObject({ body: "Klient chce maszynę z sześcioma komorami", is_idea: false });
    expect(r.calls[1]!.input).toMatchObject({ title: "Poprosiła fabrykę o wycenę", remind_at: "2026-12-01T10:00:00+01:00" });
  });

  it("A02: pomysł + zadanie na piątek (dwa obiekty)", () => {
    const r = routeCommand("Zapisz pomysł: automat do kwiatów i dodaj zadanie na piątek zadzwonić do fabryki", opts);
    expect(r.calls.map((c) => c.tool)).toEqual(["create_note", "create_task"]);
    expect(r.calls[1]!.input).toMatchObject({ title: "Zadzwonić do fabryki", due: { all_day: true, at: "2026-12-04T00:00:00+01:00" } });
  });

  it("A03: zapamiętaj preferencję (jawne polecenie)", () => {
    const r = routeCommand("Zapamiętaj, że wolę krótkie odpowiedzi", opts);
    expect(r.calls[0]).toMatchObject({ tool: "propose_memory", input: { content: "Wolę krótkie odpowiedzi", layer: "preference", explicit: true } });
  });

  it("A04: co zapamiętałeś", () => {
    expect(routeCommand("Co o mnie pamiętasz?", opts).calls[0]).toMatchObject({ tool: "retrieve_memory", input: { query: "" } });
    expect(routeCommand("Co zapamiętałeś?", opts).calls[0]?.tool).toBe("retrieve_memory");
    expect(routeCommand("Co ustaliliśmy z klientem?", opts).calls[0]).toMatchObject({ tool: "retrieve_memory", input: { query: "klientem" } });
  });

  it("A05: usuń informację", () => {
    expect(routeCommand("Usuń informację o krótkich odpowiedziach", opts).calls[0]).toMatchObject({ tool: "delete_memory", input: { query: "krótkich odpowiedziach" } });
  });

  it("nie zapisuj tego", () => {
    expect(routeCommand("Nie zapisuj tego", opts).noMemoryRequested).toBe(true);
  });

  it("dopytuje o brakującą datę i niejasną porę", () => {
    expect(routeCommand("Przypomnij mi o fakturze", opts).clarifications[0]).toContain("Kiedy");
    expect(routeCommand("Przypomnij mi jutro rano o fakturze", opts).clarifications[0]).toContain("O której");
    expect(routeCommand("Zapisz pomysł", opts).clarifications[0]).toContain("Jaki pomysł");
  });

  it("przypomnienie na dzień bez godziny używa preferencji porannej", () => {
    const r = routeCommand("Przypomnij mi w piątek o fakturze", { ...opts, morningTime: "09:00" });
    expect(r.calls[0]!.input).toMatchObject({ remind_at: "2026-12-04T09:00:00+01:00" });
  });

  it("A06: e-mail jest planowany jako send_email (integracja sprawdzana w policy)", () => {
    const r = routeCommand("Wyślij maila do jan@example.com że spotkanie przesunięte", opts);
    expect(r.calls[0]).toMatchObject({ tool: "send_email", input: { to: ["jan@example.com"] } });
  });

  it("telefon i SMS to tylko otwarcie systemowego ekranu", () => {
    expect(routeCommand("Zadzwoń pod 600 100 200", opts).calls[0]).toMatchObject({ tool: "device_action", input: { action: "dial", target: "600100200" } });
  });

  it("plan dnia", () => {
    expect(routeCommand("Co mam dziś w planie?", opts).calls[0]).toMatchObject({ tool: "get_day_plan", input: { date: "2026-11-30" } });
    expect(routeCommand("Pokaż plan dnia na jutro", opts).calls[0]).toMatchObject({ input: { date: "2026-12-01" } });
  });

  it("nierozpoznane polecenie nie jest zgadywane", () => {
    const r = routeCommand("Jaka jest stolica Australii", opts);
    expect(r.calls).toHaveLength(0);
    expect(r.unrecognized).toHaveLength(1);
  });

  it("transkrypcja bez polskich znaków", () => {
    const r = routeCommand("przypomnij mi jutro o 10 zeby zadzwonic do ksiegowej", opts);
    expect(r.calls[0]).toMatchObject({ tool: "create_reminder", input: { title: "Zadzwonic do ksiegowej" } });
  });
});
