const PRIORITY_CLASS: Record<string, string> = {
  urgent: "chip-urgent",
  high: "chip-high",
  normal: "chip-normal",
  low: "chip-low",
};

export function PriorityChip({ priority }: { priority: string }) {
  return <span className={`chip ${PRIORITY_CLASS[priority] ?? "chip-neutral"}`}>{priority}</span>;
}

export function CategoryChip({ category }: { category: string }) {
  return <span className="chip chip-neutral">{category}</span>;
}

export function EntityTypeChip({ type }: { type: string }) {
  const colors: Record<string, string> = {
    person: "chip-normal",
    organization: "chip-high",
    topic: "chip-green",
    project: "chip-urgent",
    event: "chip-neutral",
    location: "chip-neutral",
  };
  return <span className={`chip ${colors[type] ?? "chip-neutral"}`}>{type}</span>;
}
