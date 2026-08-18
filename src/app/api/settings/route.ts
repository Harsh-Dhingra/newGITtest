import { db } from "@/lib/db";
import { withSource } from "@/lib/api";
import { health, listModels, preferredChatModel, preferredEmbedModel, setPreferredModel } from "@/lib/ollama";
import { destroySession } from "@/lib/session";

export async function GET() {
  return withSource(async (source) => {
    const models = await listModels().catch(() => []);
    return {
      source,
      chatModel: preferredChatModel(),
      embedModel: preferredEmbedModel(),
      availableModels: models.map((m) => ({ name: m.name, size: m.size, details: m.details })),
      ollama: await health(),
      syncState: db().prepare(`SELECT * FROM sync_state WHERE source_id = ?`).get(source.id),
    };
  });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    chatModel?: string;
    embedModel?: string;
    disconnect?: boolean;
  };

  return withSource(async (source) => {
    if (body.disconnect) {
      db().prepare(`DELETE FROM sources WHERE id = ?`).run(source.id);
      await destroySession();
      return { disconnected: true };
    }
    if (body.chatModel) setPreferredModel("chat", body.chatModel);
    if (body.embedModel) setPreferredModel("embed", body.embedModel);
    return { chatModel: preferredChatModel(), embedModel: preferredEmbedModel() };
  });
}
