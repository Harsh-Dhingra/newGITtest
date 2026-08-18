"use client";

import { useEffect, useRef } from "react";
import type { GraphNode, GraphEdge } from "@/lib/graph/query";

type Props = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  onNodeClick?: (node: GraphNode) => void;
  selectedId?: string | null;
};

export const TYPE_COLORS: Record<string, string> = {
  person: "#7c9eff",
  organization: "#fbbf24",
  topic: "#4ade80",
  project: "#f87171",
  event: "#c084fc",
  location: "#22d3ee",
};

type Point = { x: number; y: number; vx: number; vy: number };

/**
 * Zero-dependency force-directed graph renderer. Positions live in a ref
 * (not React state) and are drawn imperatively every animation frame —
 * routing hundreds of position updates a second through React would be
 * wasted work for something the DOM never needs to see as elements.
 */
export function GraphCanvas({ nodes, edges, onNodeClick, selectedId }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({
    pos: new Map<string, Point>(),
    pan: { x: 0, y: 0 },
    zoom: 1,
    dragging: null as string | null,
    hover: null as string | null,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const state = stateRef.current;
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    const w = canvas.clientWidth || 800;
    const h = canvas.clientHeight || 600;
    for (const n of nodes) {
      if (!state.pos.has(n.id)) {
        const angle = Math.random() * Math.PI * 2;
        const r = Math.random() * Math.min(w, h) * 0.3;
        state.pos.set(n.id, { x: w / 2 + Math.cos(angle) * r, y: h / 2 + Math.sin(angle) * r, vx: 0, vy: 0 });
      }
    }
    const validIds = new Set(nodes.map((n) => n.id));
    for (const id of [...state.pos.keys()]) if (!validIds.has(id)) state.pos.delete(id);

    const radiusFor = (n: GraphNode) => 5 + Math.min(16, Math.sqrt(n.mentionCount) * 1.6);

    function step() {
      const REPULSION = 2600;
      for (let i = 0; i < nodes.length; i++) {
        const a = state.pos.get(nodes[i].id)!;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = state.pos.get(nodes[j].id)!;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy || 0.01;
          if (distSq > 90000) continue;
          const dist = Math.sqrt(distSq);
          const force = REPULSION / distSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx += fx;
          a.vy += fy;
          b.vx -= fx;
          b.vy -= fy;
        }
      }
      const SPRING = 0.02;
      const TARGET_LEN = 120;
      for (const e of edges) {
        const a = state.pos.get(e.srcId);
        const b = state.pos.get(e.dstId);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (dist - TARGET_LEN) * SPRING;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
      const cx = w / 2;
      const cy = h / 2;
      for (const n of nodes) {
        const p = state.pos.get(n.id)!;
        p.vx += (cx - p.x) * 0.001;
        p.vy += (cy - p.y) * 0.001;
        p.vx *= 0.85;
        p.vy *= 0.85;
        if (state.dragging !== n.id) {
          p.x += p.vx;
          p.y += p.vy;
        }
      }
    }

    function draw() {
      const dpr = window.devicePixelRatio || 1;
      ctx!.setTransform(1, 0, 0, 1, 0, 0);
      ctx!.clearRect(0, 0, canvas!.width, canvas!.height);
      ctx!.scale(dpr, dpr);
      ctx!.translate(state.pan.x, state.pan.y);
      ctx!.scale(state.zoom, state.zoom);

      for (const e of edges) {
        const a = state.pos.get(e.srcId);
        const b = state.pos.get(e.dstId);
        if (!a || !b) continue;
        ctx!.beginPath();
        ctx!.moveTo(a.x, a.y);
        ctx!.lineTo(b.x, b.y);
        ctx!.strokeStyle = "rgba(150,160,190,0.16)";
        ctx!.lineWidth = Math.min(4, 0.5 + Math.log2(e.weight + 1));
        ctx!.stroke();
      }

      for (const n of nodes) {
        const p = state.pos.get(n.id);
        if (!p) continue;
        const r = radiusFor(n);
        const dimmed = state.hover && state.hover !== n.id;
        ctx!.globalAlpha = dimmed ? 0.35 : 1;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx!.fillStyle = TYPE_COLORS[n.type] ?? "#9199ab";
        ctx!.fill();
        if (n.id === selectedId) {
          ctx!.lineWidth = 2;
          ctx!.strokeStyle = "#fff";
          ctx!.stroke();
        }
        ctx!.globalAlpha = 1;
        if (r > 8 || n.id === state.hover || n.id === selectedId) {
          ctx!.fillStyle = "#e8eaf0";
          ctx!.font = "11px -apple-system,sans-serif";
          ctx!.fillText(n.name, p.x + r + 4, p.y + 3);
        }
      }
    }

    let raf = 0;
    let running = true;
    function loop() {
      if (!running) return;
      step();
      draw();
      raf = requestAnimationFrame(loop);
    }

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      canvas!.width = canvas!.clientWidth * dpr;
      canvas!.height = canvas!.clientHeight * dpr;
    }
    resize();
    window.addEventListener("resize", resize);
    loop();

    function toWorld(clientX: number, clientY: number) {
      const rect = canvas!.getBoundingClientRect();
      return {
        x: (clientX - rect.left - state.pan.x) / state.zoom,
        y: (clientY - rect.top - state.pan.y) / state.zoom,
      };
    }
    function hitTest(x: number, y: number): string | null {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        const p = state.pos.get(n.id);
        if (!p) continue;
        const r = radiusFor(n) + 3;
        const dx = x - p.x;
        const dy = y - p.y;
        if (dx * dx + dy * dy <= r * r) return n.id;
      }
      return null;
    }

    let isPanning = false;
    let panStart = { x: 0, y: 0 };
    let panOrigin = { x: 0, y: 0 };
    let moved = false;

    function onMouseDown(ev: MouseEvent) {
      const { x, y } = toWorld(ev.clientX, ev.clientY);
      const hit = hitTest(x, y);
      moved = false;
      if (hit) {
        state.dragging = hit;
      } else {
        isPanning = true;
        panStart = { x: ev.clientX, y: ev.clientY };
        panOrigin = { ...state.pan };
      }
    }
    function onMouseMove(ev: MouseEvent) {
      moved = true;
      if (state.dragging) {
        const { x, y } = toWorld(ev.clientX, ev.clientY);
        const p = state.pos.get(state.dragging);
        if (p) {
          p.x = x;
          p.y = y;
          p.vx = 0;
          p.vy = 0;
        }
      } else if (isPanning) {
        state.pan.x = panOrigin.x + (ev.clientX - panStart.x);
        state.pan.y = panOrigin.y + (ev.clientY - panStart.y);
      } else {
        const { x, y } = toWorld(ev.clientX, ev.clientY);
        state.hover = hitTest(x, y);
        canvas!.style.cursor = state.hover ? "pointer" : "grab";
      }
    }
    function onMouseUp() {
      state.dragging = null;
      isPanning = false;
    }
    function onClick(ev: MouseEvent) {
      if (moved && (isPanning || state.dragging)) return;
      const { x, y } = toWorld(ev.clientX, ev.clientY);
      const hit = hitTest(x, y);
      if (hit && onNodeClick) {
        const node = nodeById.get(hit);
        if (node) onNodeClick(node);
      }
    }
    function onWheel(ev: WheelEvent) {
      ev.preventDefault();
      const delta = -ev.deltaY * 0.001;
      state.zoom = Math.min(3, Math.max(0.25, state.zoom * (1 + delta)));
    }

    canvas.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    canvas.addEventListener("click", onClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      canvas.removeEventListener("click", onClick);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [nodes, edges, onNodeClick, selectedId]);

  return <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block", cursor: "grab" }} />;
}
