import { NextResponse } from "next/server";
import { createSupabaseServer } from "@/lib/supabase/server";

// OAuth (e.g. Google SSO) redirect target: exchanges the auth code for a session.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");

  if (code) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(new URL("/dashboard", url.origin));
    }
  }

  return NextResponse.redirect(new URL("/login?error=sso", url.origin));
}
