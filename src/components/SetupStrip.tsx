"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api";

type Health = {
  configured: boolean;
  missing: { key: string; why: string }[];
  ollama: { reachable: boolean; chatModelPresent: boolean; embedModelPresent: boolean; error?: string };
  connected: boolean;
};

export function SetupStrip() {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    apiFetch<Health>("/api/health").then(setHealth).catch(() => setHealth(null));
  }, []);

  if (!health) return null;
  const allGood = health.configured && health.ollama.reachable && health.ollama.chatModelPresent && health.connected;
  if (allGood) return null;

  return (
    <div className="setup-strip">
      <p className="section-title" style={{ marginBottom: 4 }}>
        Finish setup
      </p>
      {!health.configured &&
        health.missing.map((m) => (
          <div className="setup-row" key={m.key}>
            <span className="setup-status bad" />
            <span>
              <span className="mono">{m.key}</span> missing — {m.why}
            </span>
          </div>
        ))}
      <div className="setup-row">
        <span className={`setup-status ${health.ollama.reachable ? "ok" : "bad"}`} />
        <span>
          {health.ollama.reachable ? (
            "Ollama is running"
          ) : (
            <>
              Ollama isn&apos;t reachable — run <span className="kbd">ollama serve</span>
            </>
          )}
        </span>
      </div>
      {health.ollama.reachable && (
        <div className="setup-row">
          <span className={`setup-status ${health.ollama.chatModelPresent ? "ok" : "bad"}`} />
          <span>
            {health.ollama.chatModelPresent ? (
              "Chat model ready"
            ) : (
              <>
                Chat model missing — run <span className="kbd">ollama pull llama3.1:8b</span> (or set{" "}
                <span className="mono">OLLAMA_MODEL</span>)
              </>
            )}
          </span>
        </div>
      )}
      {health.ollama.reachable && (
        <div className="setup-row">
          <span className={`setup-status ${health.ollama.embedModelPresent ? "ok" : "bad"}`} />
          <span>
            {health.ollama.embedModelPresent ? (
              "Embedding model ready"
            ) : (
              <>
                Embedding model missing — run <span className="kbd">ollama pull nomic-embed-text</span>
              </>
            )}
          </span>
        </div>
      )}
      <div className="setup-row">
        <span className={`setup-status ${health.connected ? "ok" : "bad"}`} />
        <span>
          {health.connected ? (
            "Gmail connected"
          ) : health.configured ? (
            <>
              Gmail not connected —{" "}
              <a href="/api/auth/google/start" className="btn btn-sm" style={{ marginLeft: 6 }}>
                Connect Gmail
              </a>
            </>
          ) : (
            "Gmail not connected — add Google OAuth credentials first"
          )}
        </span>
      </div>
    </div>
  );
}
