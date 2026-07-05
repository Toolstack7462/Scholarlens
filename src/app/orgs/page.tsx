import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { AppHeader } from "@/components/app-header";
import { OrgsManager } from "@/components/orgs-manager";

export default async function OrgsPage() {
  const { user } = await requireUser();
  if (!user) redirect("/login");

  return (
    <div className="flex-1">
      <AppHeader email={user.email} active="/orgs" />
      <main className="mx-auto max-w-5xl px-6 py-10">
        <h1 className="font-serif text-3xl font-semibold text-stone-900">Organizations</h1>
        <p className="mt-1 text-sm text-stone-600">
          Teams for labs, departments, and co-author groups. Org projects share their
          library, chats, and tools with every member.
        </p>
        <div className="mt-8">
          <OrgsManager myUserId={user.id} />
        </div>
      </main>
    </div>
  );
}
