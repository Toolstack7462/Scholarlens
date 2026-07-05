import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { AppHeader } from "@/components/app-header";
import { getUserPlan, PLAN_LIMITS, isUnlimited } from "@/lib/plans";
import { monthlyUsage } from "@/lib/usage";

function Meter({ used, limit }: { used: number; limit: number }) {
  if (isUnlimited(limit)) {
    return <p className="text-sm text-stone-500">{used} used · unlimited</p>;
  }
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const color = pct >= 100 ? "bg-red-600" : pct >= 80 ? "bg-amber-500" : "bg-indigo-900";
  return (
    <div>
      <div className="flex justify-between text-sm text-stone-600">
        <span>
          {used} / {limit}
        </span>
        <span>{pct}%</span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-stone-100 overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default async function UsagePage() {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");

  const plan = await getUserPlan(supabase, user.id);
  const limits = PLAN_LIMITS[plan];

  const [chat, tool, docs] = await Promise.all([
    monthlyUsage(supabase, user.id, "chat"),
    monthlyUsage(supabase, user.id, "tool"),
    monthlyUsage(supabase, user.id, "document"),
  ]);

  const { count: projectCount } = await supabase
    .from("projects")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);

  const month = new Date().toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  const cards = [
    { title: "Chat messages", subtitle: `this month (${month})`, used: chat, limit: limits.chatPerMonth },
    { title: "Tool runs", subtitle: `this month (${month})`, used: tool, limit: limits.toolsPerMonth },
    { title: "Personal projects", subtitle: "total", used: projectCount ?? 0, limit: limits.projects },
  ];

  return (
    <div className="flex-1">
      <AppHeader email={user.email} active="/usage" />
      <main className="mx-auto max-w-5xl px-6 py-10">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-serif text-3xl font-semibold text-stone-900">Usage</h1>
            <p className="mt-1 text-sm text-stone-600">
              Your consumption against the{" "}
              <span className="font-medium capitalize">{plan}</span> plan.
            </p>
          </div>
          <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-sm font-medium capitalize text-indigo-900">
            {plan} plan
          </span>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <div key={card.title} className="rounded-lg border border-stone-200 bg-white p-5">
              <h2 className="font-serif font-semibold text-stone-900">{card.title}</h2>
              <p className="text-xs text-stone-400">{card.subtitle}</p>
              <div className="mt-3">
                <Meter used={card.used} limit={card.limit} />
              </div>
            </div>
          ))}
          <div className="rounded-lg border border-stone-200 bg-white p-5">
            <h2 className="font-serif font-semibold text-stone-900">Documents indexed</h2>
            <p className="text-xs text-stone-400">this month (not capped)</p>
            <p className="mt-3 text-2xl font-semibold text-stone-800">{docs}</p>
          </div>
          <div className="rounded-lg border border-stone-200 bg-white p-5">
            <h2 className="font-serif font-semibold text-stone-900">Plan limits</h2>
            <ul className="mt-3 space-y-1 text-sm text-stone-600">
              <li>
                Documents per project:{" "}
                {isUnlimited(limits.documentsPerProject) ? "unlimited" : limits.documentsPerProject}
              </li>
              <li>Max PDF size: {limits.uploadMb} MB</li>
            </ul>
          </div>
        </div>

        <p className="mt-6 text-xs text-stone-400">
          Org-owned projects run on the organization&apos;s plan. Billing and plan upgrades are
          coming next — contact the administrator to change plans.
        </p>
      </main>
    </div>
  );
}
