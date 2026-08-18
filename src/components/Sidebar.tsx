"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api";

type SessionInfo = {
  configured: boolean;
  source: { email: string; name: string | null } | null;
};

const LINKS = [
  { href: "/", label: "Overview", icon: "◱" },
  { href: "/graph", label: "Graph", icon: "◈" },
  { href: "/groups", label: "Groups", icon: "▤" },
  { href: "/inbox", label: "Inbox", icon: "✉" },
  { href: "/ask", label: "Ask", icon: "✦" },
  { href: "/settings", label: "Settings", icon: "⚙" },
];

export function Sidebar() {
  const pathname = usePathname();
  const [session, setSession] = useState<SessionInfo | null>(null);

  useEffect(() => {
    apiFetch<SessionInfo>("/api/session").then(setSession).catch(() => setSession(null));
  }, [pathname]);

  return (
    <nav className="sidebar">
      <div className="brand">
        <span className="brand-dot" />
        MailMind
      </div>
      {LINKS.map((link) => {
        const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
        return (
          <Link key={link.href} href={link.href} className={`nav-link${active ? " active" : ""}`}>
            <span aria-hidden>{link.icon}</span>
            {link.label}
          </Link>
        );
      })}
      <div className="nav-spacer" />
      {session?.source ? (
        <div className="account-chip">
          <strong>{session.source.name ?? session.source.email}</strong>
          {session.source.email}
        </div>
      ) : (
        <div className="account-chip">Not connected</div>
      )}
    </nav>
  );
}
