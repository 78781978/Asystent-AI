export class AppError extends Error {
  constructor(public code: string, public statusCode: number, message: string, public details?: unknown) {
    super(message);
  }
}
export const notFound = (what = "Zasób") => new AppError("not_found", 404, `${what} nie istnieje lub nie masz do niego dostępu.`);
export const badRequest = (msg: string, details?: unknown) => new AppError("invalid_request", 400, msg, details);
export const conflict = (code: string, msg: string) => new AppError(code, 409, msg);
export const forbidden = (msg = "Brak uprawnień.") => new AppError("forbidden", 403, msg);

/** Bezpieczny komunikat błędu do zapisu w bazie/kliencie — bez stack trace, sekretów i treści SQL. */
export function sanitizeError(e: unknown): { code: string; message: string } {
  if (e instanceof AppError) return { code: e.code, message: e.message };
  const pg = e as { code?: string };
  if (pg && typeof pg.code === "string" && /^[0-9A-Z]{5}$/.test(pg.code)) {
    if (pg.code === "42501") return { code: "permission_denied", message: "Odmowa dostępu (RLS)." };
    if (pg.code === "23505") return { code: "duplicate", message: "Taki rekord już istnieje." };
    if (pg.code === "23503") return { code: "invalid_reference", message: "Powiązany obiekt nie istnieje." };
    if (pg.code === "23514") return { code: "constraint_violation", message: "Nieprawidłowe dane." };
    return { code: "database_error", message: "Błąd bazy danych." };
  }
  if (e instanceof Error && e.name === "TimeoutError") return { code: "timeout", message: "Przekroczono limit czasu." };
  return { code: "internal_error", message: "Wewnętrzny błąd serwera." };
}
