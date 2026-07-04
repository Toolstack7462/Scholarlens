"use client";

import { createSupabaseBrowser } from "@/lib/supabase/client";

export function SignOutButton() {
  return (
    <button
      onClick={async () => {
        await createSupabaseBrowser().auth.signOut();
        window.location.assign("/login");
      }}
      className="text-sm text-stone-500 hover:text-stone-800"
    >
      Sign out
    </button>
  );
}
