import type { Metadata } from "next";
import { ChatsView } from "@/components/chats/ChatsView";
import { PageHeader } from "@/components/layout/PageHeader";
import { can } from "@/lib/auth/permissions";
import { requirePagePermission } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Chats" };

export default async function ChatsPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const session = await requirePagePermission("chats:read");
  const { c } = await searchParams;
  return (
    <>
      <PageHeader icon="chats" title="Chats" subtitle="Conversaciones de WhatsApp con tus clientes" />
      <ChatsView canWrite={can(session.user.role, "chats:write")} initialConversationId={Number(c) || null} />
    </>
  );
}
