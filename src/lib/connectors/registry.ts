import type { Connector } from "./types";
import { gmailConnector } from "./gmail";

const connectors: Record<string, Connector> = {
  gmail: gmailConnector,
};

export function getConnector(id: string): Connector {
  const connector = connectors[id];
  if (!connector) throw new Error(`Unknown connector: ${id}`);
  return connector;
}

export function listConnectors(): Connector[] {
  return Object.values(connectors);
}
