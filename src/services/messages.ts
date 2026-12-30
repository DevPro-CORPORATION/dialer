/**
 * Real relay messaging client wired to the Worker's D1 + WebSocket relay API.
 * Contains zero mock or placeholder conversations.
 */

import { API_BASE } from "../theme";

export interface RelayMessage {
  id: string;
  fromId: string;
  toId: string;
  body: string;
  status: string;
  createdAt: number;
}

export async function fetchMessages(peerId: string, withId?: string): Promise<RelayMessage[]> {
  const params = new URLSearchParams({ peer: peerId });
  if (withId && withId.trim()) params.set("with", withId.trim());
  const resp = await fetch(`${API_BASE}/api/messages?${params.toString()}`, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) {
    throw new Error(`Could not load messages (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as { ok?: boolean; messages?: RelayMessage[] };
  return Array.isArray(data.messages) ? data.messages : [];
}

export async function sendRelayMessage(
  fromId: string,
  toId: string,
  body: string,
  clientMsgId?: string
): Promise<RelayMessage> {
  const resp = await fetch(`${API_BASE}/api/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fromId: fromId.trim(),
      toId: toId.trim() || "admin",
      body: body.trim(),
      clientMsgId,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: RelayMessage;
    error?: string;
  };
  if (!resp.ok || !data.message) {
    throw new Error(data.error || `Failed to send message (HTTP ${resp.status})`);
  }
  return data.message;
}
