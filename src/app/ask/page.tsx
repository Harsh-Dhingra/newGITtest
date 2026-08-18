"use client";

import { useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/client/api";

type AskResult = {
  answer: string;
  citations: string[];
  context: { documentId: string; title: string | null; snippet: string; fromEmail: string | null; score: number; matchedVia: string[] }[];
};

type Turn = { question: string; result?: AskResult; error?: string; loading?: boolean };

const SUGGESTIONS = [
  "Is hafte kya pending hai?",
  "What's outstanding this week?",
  "Summarize anything about budget or finance",
  "What did we discuss about the project timeline?",
];

export default function AskPage() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");

  const ask = async (question: string) => {
    if (!question.trim()) return;
    setInput("");
    setTurns((prev) => [...prev, { question, loading: true }]);
    try {
      const result = await apiFetch<AskResult>("/api/ask", {
        method: "POST",
        body: JSON.stringify({ question }),
      });
      setTurns((prev) => prev.map((t, i) => (i === prev.length - 1 ? { question, result } : t)));
    } catch (err) {
      setTurns((prev) =>
        prev.map((t, i) => (i === prev.length - 1 ? { question, error: err instanceof Error ? err.message : String(err) } : t)),
      );
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Ask</h1>
          <p className="page-sub">Chat over your mailbox — answered locally, with citations.</p>
        </div>
      </div>

      {turns.length === 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <p className="section-title">Try asking</p>
          <div className="flex gap-1 wrap">
            {SUGGESTIONS.map((s) => (
              <button key={s} className="chip chip-neutral" style={{ cursor: "pointer" }} onClick={() => ask(s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex-col gap-2" style={{ marginBottom: 16 }}>
        {turns.map((t, i) => (
          <div key={i} className="card">
            <p style={{ fontWeight: 600, marginBottom: 8 }}>{t.question}</p>
            {t.loading && <span className="spinner" />}
            {t.error && <p style={{ color: "var(--red)" }}>{t.error}</p>}
            {t.result && (
              <>
                <p style={{ margin: "0 0 10px" }}>{t.result.answer}</p>
                {t.result.context.length > 0 && (
                  <>
                    <p className="section-title">Sources</p>
                    <div className="flex-col gap-1">
                      {t.result.context.map((c) => (
                        <Link
                          key={c.documentId}
                          href={`/inbox/${c.documentId}`}
                          className="list-item"
                          style={{
                            display: "block",
                            fontSize: 12.5,
                            opacity: t.result!.citations.includes(c.documentId) ? 1 : 0.55,
                          }}
                        >
                          <strong>{c.title ?? "(no subject)"}</strong>
                          <span className="faint"> — {c.fromEmail}</span>
                          <div className="faint" style={{ fontSize: 11 }}>via {c.matchedVia.join(", ")}</div>
                        </Link>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        ))}
      </div>

      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <input
          className="input"
          placeholder="Ask about your inbox…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button className="btn btn-primary" type="submit">
          Ask
        </button>
      </form>
    </div>
  );
}
