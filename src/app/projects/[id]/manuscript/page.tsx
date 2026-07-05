import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { ManuscriptStudio } from "@/components/manuscript-studio";
import { SignOutButton } from "@/components/sign-out-button";

export default async function ManuscriptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");

  const { id } = await params;

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, research_question")
    .eq("id", id)
    .single();
  if (!project) notFound();

  const { data: documents } = await supabase
    .from("documents")
    .select("id, filename, status, page_count")
    .eq("project_id", id)
    .eq("status", "ready")
    .order("created_at", { ascending: false });

  // One studio per project for now; load the latest manuscript if it exists.
  const { data: manuscript } = await supabase
    .from("manuscripts")
    .select("*")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: sections } = manuscript
    ? await supabase
        .from("manuscript_sections")
        .select("id, key, title, position, content, evidence, updated_at")
        .eq("manuscript_id", manuscript.id)
        .order("position", { ascending: true })
    : { data: [] };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      <header className="border-b border-stone-200 bg-white shrink-0">
        <div className="px-6 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <Link
              href={`/projects/${id}`}
              className="text-xs text-stone-500 hover:text-indigo-900"
            >
              ← {project.title}
            </Link>
            <h1 className="font-serif text-lg font-semibold text-stone-900">
              Journal Manuscript Studio
            </h1>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <span className="text-sm font-medium tracking-widest uppercase text-indigo-900 hidden sm:block">
              ScholarLens
            </span>
            <SignOutButton />
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-8">
        <ManuscriptStudio
          projectId={id}
          documents={documents ?? []}
          initialManuscript={manuscript}
          initialSections={sections ?? []}
        />
      </main>
    </div>
  );
}
