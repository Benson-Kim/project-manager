import { auth } from "@/lib/auth/provider";
import { SettingsNavigation } from "./settings-navigation";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const session = await auth.requireSession();
  return (
    <>
      <SettingsNavigation isAdmin={session.role === "Admin"} />
      {children}
    </>
  );
}
