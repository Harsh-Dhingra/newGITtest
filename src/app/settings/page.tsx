"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api";

type Settings = {
  source: { id: string; email: string; name: string | null };
  chatModel: string;
  embedModel: string;
  availableModels: { name: string; size: number; details?: { parameter_size?: string } }[];
  ollama: { reachable: boolean; chatModelPresent: boolean; embedModelPresent: boolean; error?: string };
  syncState: { last_synced_at: number | null; last_enriched_at: number | null; total_synced: number } | null;
};

function formatBytes(n: number): string {
  if (n > 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n > 1e6) return `${(n / 1e6).toFixed(0)} MB`;
  return `${n} B`;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () => {
    apiFetch<Settings>("/api/settings")
      .then((s) => {
        setSettings(s);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(load, []);

  const setModel = async (kind: "chatModel" | "embedModel", value: string) => {
    setSaving(true);
    try {
      await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ [kind]: value }) });
      load();
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    if (!confirm("Disconnect this Gmail account? All synced data for it will be deleted.")) return;
    await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ disconnect: true }) });
    window.location.href = "/";
  };

  if (error) {
    return (
      <div className="card empty-state">
        <p>{error}</p>
        <a href="/api/auth/google/start" className="btn btn-primary" style={{ marginTop: 10 }}>
          Connect Gmail
        </a>
      </div>
    );
  }
  if (!settings) return <span className="spinner" />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">Everything here runs on your machine.</p>
        </div>
      </div>

      <div className="flex-col gap-2">
        <div className="card">
          <p className="section-title">Account</p>
          <p style={{ margin: "0 0 10px" }}>
            {settings.source.name ?? settings.source.email} <span className="faint">({settings.source.email})</span>
          </p>
          {settings.syncState && (
            <p className="faint" style={{ fontSize: 12.5 }}>
              {settings.syncState.total_synced} emails synced
              {settings.syncState.last_synced_at ? ` · last synced ${new Date(settings.syncState.last_synced_at).toLocaleString()}` : ""}
            </p>
          )}
          <button className="btn btn-sm" style={{ marginTop: 10, borderColor: "var(--red)", color: "var(--red)" }} onClick={disconnect}>
            Disconnect Gmail
          </button>
        </div>

        <div className="card">
          <p className="section-title">Ollama</p>
          <div className="flex gap-1" style={{ marginBottom: 10 }}>
            <span className={`setup-status ${settings.ollama.reachable ? "ok" : "bad"}`} />
            {settings.ollama.reachable ? "Reachable" : `Unreachable — ${settings.ollama.error ?? "run ollama serve"}`}
          </div>

          <label className="faint" style={{ fontSize: 12 }}>
            Chat / extraction model
          </label>
          <select
            className="select"
            style={{ width: "100%", marginBottom: 12 }}
            value={settings.chatModel}
            disabled={saving}
            onChange={(e) => setModel("chatModel", e.target.value)}
          >
            <option value={settings.chatModel}>{settings.chatModel}</option>
            {settings.availableModels
              .filter((m) => m.name !== settings.chatModel)
              .map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} ({formatBytes(m.size)})
                </option>
              ))}
          </select>

          <label className="faint" style={{ fontSize: 12 }}>
            Embedding model
          </label>
          <select
            className="select"
            style={{ width: "100%" }}
            value={settings.embedModel}
            disabled={saving}
            onChange={(e) => setModel("embedModel", e.target.value)}
          >
            <option value={settings.embedModel}>{settings.embedModel}</option>
            {settings.availableModels
              .filter((m) => m.name !== settings.embedModel)
              .map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} ({formatBytes(m.size)})
                </option>
              ))}
          </select>

          {settings.availableModels.length === 0 && (
            <p className="faint" style={{ fontSize: 12, marginTop: 10 }}>
              No models found. Run <span className="kbd">ollama pull llama3.1:8b</span> and{" "}
              <span className="kbd">ollama pull nomic-embed-text</span>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
