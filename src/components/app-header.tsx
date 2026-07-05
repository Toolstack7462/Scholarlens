import Link from "next/link";
import { SignOutButton } from "@/components/sign-out-button";

const NAV = [
  { href: "/dashboard", label: "Projects" },
  { href: "/orgs", label: "Organizations" },
  { href: "/usage", label: "Usage" },
] as const;

export function AppHeader({ email, active }: { email?: string | null; active?: string }) {
  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto max-w-5xl px-6 py-4 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-6">
          <Link
            href="/dashboard"
            className="text-sm font-medium tracking-widest uppercase text-indigo-900"
          >
            ScholarLens
          </Link>
          <nav className="flex items-center gap-4">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`text-sm ${
                  active === item.href
                    ? "font-medium text-indigo-950"
                    : "text-stone-500 hover:text-stone-800"
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-4">
          {email && <span className="text-sm text-stone-500 hidden sm:block">{email}</span>}
          <SignOutButton />
        </div>
      </div>
    </header>
  );
}
