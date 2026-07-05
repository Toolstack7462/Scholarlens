import { NextResponse } from "next/server";
import { createSupabaseServer } from "@/lib/supabase/server";

// OAuth / recovery-email redirect target: exchanges the auth code for a
// session, then forwards to `next` (e.g. /auth/reset) or the dashboard.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const nextParam = url.searchParams.get("next") ?? "/dashboard";
  // Only allow same-origin relative paths.
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/dashboard";

  if (code) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(new URL(next, url.origin));
    }
  }

  return NextResponse.redirect(new URL("/login?error=sso", url.origin));
}
