import type { Metadata } from "next";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { MentionedMePanel } from "@/modules/meetings/components/mentioned-me-panel";
import { TodoScreen } from "./todo/todo-screen";

export const metadata: Metadata = {
  title: `${messages.home.title} — ${messages.app.name}`,
};

/**
 * The dashboard: where this person has been named and is needed, then their
 * to-do calendar across projects, and a new to-do from any day.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, raw] = await Promise.all([auth.requireSession(), searchParams]);
  return (
    <div className="flex flex-col gap-6">
      <MentionedMePanel userId={session.userId} />
      <TodoScreen raw={raw} calendarOnly />
    </div>
  );
}
