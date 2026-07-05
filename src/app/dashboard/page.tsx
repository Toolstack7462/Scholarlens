import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { NewProjectForm } from "@/components/new-project-form";
import { AppHeader } from "@/components/app-header";
import { DeleteProjectButton } from "@/components/delete-project-button";

export default async function DashboardPage() {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");

  // RLS returns personal projects + projects of organizations I belong to.
  const { data: projects } = await supabase
    .from("projects")
    .select("id, title, research_question, created_at, user_id, org_id, organizations(name)")
    .order("created_at", { ascending: false });

  const { data: docRows } = await supabase.from("documents").select("project_id");
  const docCounts = new Map<string, number>();
  for (const row of docRows ?? []) {
    docCounts.set(row.project_id, (docCounts.get(row.project_id) ?? 0) + 1);
  }

  return (
    <div className="flex-1">
      <AppHeader email={user.email} active="/dashboard" />

      <main className="mx-auto max-w-5xl px-6 py-10">
        <div className="flex items-start justify-between gap-6 flex-wrap">
          <div>
            <h1 className="font-serif text-3xl font-semibold text-stone-900">
              Research projects
            </h1>
            <p className="mt-1 text-sm text-stone-600">
              One project per topic. Upload its literature, then chat and run tools against it.
              Organization projects are shared with your team.
            </p>
          </div>
          <NewProjectForm />
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(projects ?? []).map((p) => {
            const orgName = (p.organizations as unknown as { name: string } | null)?.name;
            return (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="group rounded-lg border border-stone-200 bg-white p-5 hover:border-indigo-800 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-serif text-lg font-semibold text-stone-900 group-hover:text-indigo-950">
                    {p.title}
                  </h2>
                  {p.user_id === user.id && <DeleteProjectButton projectId={p.id} />}
                </div>
                {orgName && (
                  <span className="mt-1.5 inline-block rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-900">
                    {orgName}
                  </span>
                )}
                {p.research_question && (
                  <p className="mt-2 text-sm text-stone-600 line-clamp-2">
                    {p.research_question}
                  </p>
                )}
                <p className="mt-3 text-xs text-stone-400">
                  {docCounts.get(p.id) ?? 0} document
                  {(docCounts.get(p.id) ?? 0) === 1 ? "" : "s"} ·{" "}
                  {new Date(p.created_at).toLocaleDateString()}
                </p>
              </Link>
            );
          })}
        </div>

        {(projects ?? []).length === 0 && (
          <div className="mt-8 rounded-lg border border-dashed border-stone-300 bg-white/60 p-10 text-center">
            <p className="text-stone-600">
              No projects yet. Create one and upload the PDFs for your thesis,
              review article, or research proposal.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
