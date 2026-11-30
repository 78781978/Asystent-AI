/**
 * @vero/contracts — wspólne kontrakty (Zod) między aplikacją mobilną, API, workerem i agentem głosowym.
 * Każda zmiana tutaj jest zmianą kontraktu API: aktualizuj docs/API.md.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Typy bazowe
// ---------------------------------------------------------------------------
export const Uuid = z.string().uuid();
export const IsoDateTime = z.string().datetime({ offset: true });

export function isValidIanaTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
export const IanaTimezone = z.string().min(1).max(64).refine(isValidIanaTimezone, "Nieprawidłowa strefa czasowa IANA");

export const Risk = z.enum(["R0", "R1", "R2", "R3", "R4"]);
export type Risk = z.infer<typeof Risk>;

export const RunStatus = z.enum([
  "pending", "planning", "awaiting_approval", "queued", "running",
  "succeeded", "partially_succeeded", "failed", "cancelled",
]);
export type RunStatus = z.infer<typeof RunStatus>;

export const StepStatus = z.enum([
  "pending", "awaiting_approval", "queued", "running", "succeeded", "failed", "cancelled", "skipped", "unsupported",
]);
export type StepStatus = z.infer<typeof StepStatus>;

/** Status wyniku narzędzia (Załącznik A). "accepted" ≠ "succeeded". */
export const ToolStatus = z.enum(["succeeded", "failed", "accepted", "awaiting_approval", "unsupported", "denied"]);
export type ToolStatus = z.infer<typeof ToolStatus>;

export const MemoryStatus = z.enum(["proposed", "confirmed", "archived", "deleted"]);
export const MemoryLayer = z.enum(["fact", "preference", "project", "procedure"]);
export const TaskStatus = z.enum(["todo", "in_progress", "done", "cancelled"]);
export const Recurrence = z.enum(["daily", "weekdays", "weekly", "monthly", "yearly"]);
export const AutonomyLevel = z.number().int().min(1).max(5);

export const DeviceCapabilityStatus = z.enum([
  "supported", "requires_permission", "requires_integration", "requires_user_interaction", "unsupported",
]);
export type DeviceCapabilityStatus = z.infer<typeof DeviceCapabilityStatus>;

export const IntegrationStatus = z.enum(["connected", "expired", "disabled", "not_configured", "unavailable", "revoked"]);

// ---------------------------------------------------------------------------
// Wejścia narzędzi (Tool Registry). Model NIGDY nie podaje userId/workspaceId.
// ---------------------------------------------------------------------------
const Title = z.string().trim().min(1).max(500);

export const CreateNoteInput = z.object({
  title: z.string().trim().max(300).default(""),
  body: z.string().max(100_000).default(""),
  source_text: z.string().max(100_000).optional(),
  mode: z.enum(["exact", "organized", "summary", "action_list", "expanded"]).default("exact"),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  is_idea: z.boolean().default(false),
  pinned: z.boolean().default(false),
  project_id: Uuid.optional(),
  client_id: Uuid.optional(),
}).strict();

export const UpdateNoteInput = z.object({
  note_id: Uuid,
  title: z.string().trim().max(300).optional(),
  body: z.string().max(100_000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  pinned: z.boolean().optional(),
  expected_version: z.number().int().positive().optional(),
}).strict();

export const ListNotesInput = z.object({
  query: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(50).default(20),
}).strict();

export const DeleteNoteInput = z.object({ note_id: Uuid }).strict();

export const DueSpec = z.object({
  at: IsoDateTime,
  timezone: IanaTimezone,
  all_day: z.boolean().default(false),
}).strict();

export const CreateTaskInput = z.object({
  title: Title,
  description: z.string().max(10_000).optional(),
  priority: z.number().int().min(1).max(4).default(3),
  due: DueSpec.optional(),
  estimate_minutes: z.number().int().min(1).max(10_000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  context: z.enum(["private", "business"]).default("private"),
  recurrence: Recurrence.optional(),
  project_id: Uuid.optional(),
  parent_task_id: Uuid.optional(),
  client_id: Uuid.optional(),
}).strict();

export const UpdateTaskInput = z.object({
  task_id: Uuid,
  title: Title.optional(),
  description: z.string().max(10_000).nullable().optional(),
  status: TaskStatus.optional(),
  priority: z.number().int().min(1).max(4).optional(),
  due: DueSpec.nullable().optional(),
  expected_version: z.number().int().positive().optional(),
}).strict();

export const SearchTasksInput = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.array(TaskStatus).optional(),
  due_before: IsoDateTime.optional(),
  limit: z.number().int().min(1).max(50).default(20),
}).strict();

export const DeleteTaskInput = z.object({ task_id: Uuid }).strict();

export const CreateReminderInput = z.object({
  title: z.string().trim().min(1).max(300),
  body: z.string().max(2000).optional(),
  remind_at: IsoDateTime,
  timezone: IanaTimezone,
  kind: z.enum(["time", "recurring", "before_event", "payment", "document", "contract", "callback", "birthday", "follow_up"]).default("time"),
  recurrence: Recurrence.optional(),
  task_id: Uuid.optional(),
  sensitive: z.boolean().default(false),
  client_id: Uuid.optional(),
}).strict();

export const UpdateReminderInput = z.object({
  reminder_id: Uuid,
  title: z.string().trim().min(1).max(300).optional(),
  remind_at: IsoDateTime.optional(),
  timezone: IanaTimezone.optional(),
  status: z.enum(["active", "done", "cancelled"]).optional(),
}).strict();

export const CancelReminderInput = z.object({ reminder_id: Uuid }).strict();
export const ListRemindersInput = z.object({
  status: z.enum(["active", "done", "cancelled"]).optional(),
  limit: z.number().int().min(1).max(50).default(20),
}).strict();

export const ProposeMemoryInput = z.object({
  content: z.string().trim().min(1).max(4000),
  layer: MemoryLayer.default("fact"),
  category: z.string().trim().min(1).max(60).default("general"),
  /** true tylko gdy użytkownik wprost poprosił „zapamiętaj” */
  explicit: z.boolean().default(false),
  project_id: Uuid.optional(),
}).strict();

export const RetrieveMemoryInput = z.object({
  query: z.string().trim().max(500).default(""),
  limit: z.number().int().min(1).max(20).default(8),
  include_proposed: z.boolean().default(false),
}).strict();

export const DeleteMemoryInput = z.object({
  memory_id: Uuid.optional(),
  query: z.string().trim().min(2).max(500).optional(),
  mode: z.enum(["archive", "delete"]).default("delete"),
}).strict().refine((v) => v.memory_id || v.query, { message: "Wymagany memory_id lub query" });

export const GetDayPlanInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

export const GetRunStatusInput = z.object({ run_id: Uuid }).strict();

export const SendEmailInput = z.object({
  to: z.array(z.string().email()).min(1).max(20),
  subject: z.string().trim().min(1).max(300),
  body: z.string().min(1).max(50_000),
  account: z.string().max(200).optional(),
}).strict();

/** Narzędzia urządzenia: wykonywane przez klienta; serwer tylko planuje i loguje. */
export const DeviceActionInput = z.object({
  action: z.enum(["open_url", "dial", "compose_sms", "compose_email", "navigate"]),
  target: z.string().trim().min(1).max(2000),
  body: z.string().max(2000).optional(),
}).strict();

export const ToolInputSchemas = {
  create_note: CreateNoteInput,
  update_note: UpdateNoteInput,
  list_notes: ListNotesInput,
  delete_note: DeleteNoteInput,
  create_task: CreateTaskInput,
  update_task: UpdateTaskInput,
  search_tasks: SearchTasksInput,
  delete_task: DeleteTaskInput,
  create_reminder: CreateReminderInput,
  update_reminder: UpdateReminderInput,
  cancel_reminder: CancelReminderInput,
  list_reminders: ListRemindersInput,
  propose_memory: ProposeMemoryInput,
  retrieve_memory: RetrieveMemoryInput,
  delete_memory: DeleteMemoryInput,
  get_day_plan: GetDayPlanInput,
  get_run_status: GetRunStatusInput,
  send_email: SendEmailInput,
  device_action: DeviceActionInput,
} as const;
export type ToolName = keyof typeof ToolInputSchemas;
export const ToolNameSchema = z.enum(Object.keys(ToolInputSchemas) as [ToolName, ...ToolName[]]);

export const ToolResultSchema = z.object({
  status: ToolStatus,
  data: z.unknown().optional(),
  externalId: z.string().optional(),
  runId: z.string(),
  stepId: z.string().optional(),
  approvalId: z.string().optional(),
  errorCode: z.string().optional(),
  userMessage: z.string(),
});
export type ToolResult<T = unknown> = Omit<z.infer<typeof ToolResultSchema>, "data"> & { data?: T };

// ---------------------------------------------------------------------------
// API: polecenia, przebiegi, zgody
// ---------------------------------------------------------------------------
export const CommandRequest = z.object({
  text: z.string().trim().min(1).max(4000),
  conversation_id: Uuid.optional(),
  timezone: IanaTimezone.optional(),
  idempotency_key: z.string().min(8).max(200).optional(),
  source: z.enum(["text", "voice"]).default("text"),
  no_memory: z.boolean().default(false),
}).strict();
export type CommandRequest = z.infer<typeof CommandRequest>;

export const StepView = z.object({
  id: z.string(),
  seq: z.number(),
  tool_name: z.string(),
  risk: Risk,
  status: StepStatus,
  user_message: z.string().nullable(),
  output: z.unknown().nullable(),
  approval_id: z.string().nullable(),
  error_code: z.string().nullable(),
});
export type StepView = z.infer<typeof StepView>;

export const CommandResponse = z.object({
  run_id: z.string(),
  conversation_id: z.string(),
  status: RunStatus,
  reply: z.string(),
  steps: z.array(StepView),
  clarifications: z.array(z.string()),
  device_actions: z.array(DeviceActionInput),
  planner: z.enum(["deterministic", "llm", "voice_agent", "workflow"]),
});
export type CommandResponse = z.infer<typeof CommandResponse>;

export const ToolInvokeRequest = z.object({
  input: z.record(z.string(), z.unknown()),
  idempotency_key: z.string().min(8).max(200),
  run_id: Uuid.optional(),
  voice_session_id: Uuid.optional(),
}).strict();

export const ApprovalDecision = z.object({
  /** Hash payloadu, który użytkownik widział. Niezgodny hash = zgoda nieważna. */
  payload_hash: z.string().length(64),
}).strict();

export const VoiceSessionRequest = z.object({
  device_id: Uuid.optional(),
  conversation_id: Uuid.optional(),
  timezone: IanaTimezone.optional(),
  no_memory: z.boolean().default(false),
}).strict();

export const DeviceRegisterRequest = z.object({
  platform: z.enum(["ios", "android", "web"]),
  push_token: z.string().max(400).nullable().optional(),
  push_provider: z.enum(["expo", "apns", "fcm"]).optional(),
  os_version: z.string().max(40).optional(),
  app_version: z.string().max(40).optional(),
  notifications_permission: z.enum(["granted", "denied", "undetermined"]).default("undetermined"),
}).strict();

export const PreferencesPatch = z.object({
  autonomy_level: AutonomyLevel.optional(),
  memory_enabled: z.boolean().optional(),
  memory_disabled_categories: z.array(z.string().max(60)).max(50).optional(),
  transcript_retention_days: z.number().int().min(0).max(3650).optional(),
  quiet_hours_start: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  quiet_hours_end: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  default_morning_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  lock_screen_previews: z.boolean().optional(),
  stats_enabled: z.boolean().optional(),
}).strict();

export const AssistantProfilePatch = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  voice_id: z.string().max(100).nullable().optional(),
  language: z.enum(["pl", "en"]).optional(),
  speech_rate: z.number().min(0.7).max(1.2).optional(),
  address_form: z.enum(["ty", "pan_pani", "imie"]).optional(),
  response_length: z.enum(["short", "medium", "long"]).optional(),
  formality: z.enum(["casual", "neutral", "formal"]).optional(),
  persona: z.enum(["secretary", "manager", "friendly", "advisor", "focus"]).optional(),
}).strict();

export const ProfilePatch = z.object({
  display_name: z.string().trim().max(120).nullable().optional(),
  timezone: IanaTimezone.optional(),
  locale: z.enum(["pl-PL", "en-US", "en-GB"]).optional(),
}).strict();

export const ConsentRequest = z.object({
  consent_type: z.enum([
    "terms", "privacy_policy", "ai_disclosure", "age_18_plus", "memory", "microphone",
    "notifications", "location", "documents", "external_services", "sensitive_memory", "marketing",
  ]),
  granted: z.boolean(),
  document_version: z.string().max(20).default("2026-11"),
}).strict();

export const OnboardingRequest = z.object({
  confirm_age_18_plus: z.literal(true),
  accept_terms: z.literal(true),
  accept_privacy_policy: z.literal(true),
  acknowledge_ai: z.literal(true),
  memory_opt_in: z.boolean(),
  display_name: z.string().trim().max(120).optional(),
  timezone: IanaTimezone.optional(),
}).strict();

export const ErrorBody = z.object({
  error: z.object({ code: z.string(), message: z.string(), correlation_id: z.string().optional() }),
});
