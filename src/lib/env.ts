/**
 * Central, lazily-validated access to configuration.
 *
 * Nothing throws at import time: the app must stay bootable with an empty
 * `.env.local` so the setup screen can tell the user what is missing.
 */

function optional(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

export const config = {
  google: {
    get clientId() {
      return optional("GOOGLE_CLIENT_ID");
    },
    get clientSecret() {
      return optional("GOOGLE_CLIENT_SECRET");
    },
    get redirectUri() {
      return optional(
        "GOOGLE_REDIRECT_URI",
        "http://localhost:3000/api/auth/google/callback",
      );
    },
  },
  ollama: {
    get baseUrl() {
      return optional("OLLAMA_BASE_URL", "http://127.0.0.1:11434").replace(
        /\/+$/,
        "",
      );
    },
    get model() {
      return optional("OLLAMA_MODEL", "llama3.1:8b");
    },
    get embedModel() {
      return optional("OLLAMA_EMBED_MODEL", "nomic-embed-text");
    },
  },
  get aiConcurrency() {
    const n = Number(optional("AI_CONCURRENCY", "2"));
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 8) : 2;
  },
  get sessionSecret() {
    return optional("SESSION_SECRET");
  },
  get encryptionKey() {
    return optional("ENCRYPTION_KEY");
  },
  get databasePath() {
    return optional("DATABASE_PATH", "./data/mailmind.db");
  },
};

export type MissingConfig = { key: string; why: string };

/** Everything the app needs before it can talk to Gmail. */
export function missingConfig(): MissingConfig[] {
  const missing: MissingConfig[] = [];
  if (!config.google.clientId)
    missing.push({ key: "GOOGLE_CLIENT_ID", why: "Google OAuth client id" });
  if (!config.google.clientSecret)
    missing.push({
      key: "GOOGLE_CLIENT_SECRET",
      why: "Google OAuth client secret",
    });
  if (!config.sessionSecret)
    missing.push({
      key: "SESSION_SECRET",
      why: "signs the session cookie — `openssl rand -hex 32`",
    });
  if (!/^[0-9a-fA-F]{64}$/.test(config.encryptionKey))
    missing.push({
      key: "ENCRYPTION_KEY",
      why: "64 hex chars, encrypts Google tokens at rest — `openssl rand -hex 32`",
    });
  return missing;
}

export function isConfigured(): boolean {
  return missingConfig().length === 0;
}
