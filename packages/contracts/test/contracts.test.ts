import { describe, expect, it } from "vitest";
import { CreateTaskInput, CreateReminderInput, DeleteMemoryInput, CommandRequest, ToolNameSchema } from "../src/index.js";

describe("kontrakty narzędzi", () => {
  it("odrzucają identyfikatory tożsamości podane przez model (strict)", () => {
    expect(CreateTaskInput.safeParse({ title: "x", user_id: "u" }).success).toBe(false);
    expect(CreateTaskInput.safeParse({ title: "x", workspace_id: "w" }).success).toBe(false);
  });
  it("przypomnienie wymaga ISO z offsetem i poprawnej strefy IANA", () => {
    expect(CreateReminderInput.safeParse({ title: "a", remind_at: "2026-12-01 10:00", timezone: "Europe/Warsaw" }).success).toBe(false);
    expect(CreateReminderInput.safeParse({ title: "a", remind_at: "2026-12-01T10:00:00+01:00", timezone: "Mars/Olympus" }).success).toBe(false);
    expect(CreateReminderInput.safeParse({ title: "a", remind_at: "2026-12-01T10:00:00+01:00", timezone: "Europe/Warsaw" }).success).toBe(true);
  });
  it("delete_memory wymaga id lub zapytania", () => {
    expect(DeleteMemoryInput.safeParse({}).success).toBe(false);
    expect(DeleteMemoryInput.safeParse({ query: "kawa" }).success).toBe(true);
  });
  it("limity długości poleceń i nazwy narzędzi", () => {
    expect(CommandRequest.safeParse({ text: "x".repeat(4001) }).success).toBe(false);
    expect(ToolNameSchema.safeParse("transfer_money").success).toBe(false);
  });
});
