import { loadConfig } from "./config.js";
import { buildApp } from "./app.js";

const config = loadConfig();
const { app } = await buildApp(config);
await app.listen({ port: config.PORT, host: config.HOST });
app.log.info({ voice: config.voiceConfigured, llm: config.llmConfigured, devLogin: config.devLoginEnabled }, "VERO API started");

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
