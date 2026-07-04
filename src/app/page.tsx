import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";

export default async function Home() {
  const { user } = await requireUser();
  if (user) redirect("/dashboard");

  return (
    <main className="flex-1 flex flex-col items-center justify-center px-6 py-16">
      <div className="max-w-2xl text-center">
        <p className="text-sm font-medium tracking-widest uppercase text-indigo-900">
          ScholarLens
        </p>
        <h1 className="mt-4 font-serif text-4xl sm:text-5xl font-semibold leading-tight text-stone-900">
          Your literature, answered with page-level citations.
        </h1>
        <p className="mt-5 text-lg text-stone-600 leading-relaxed">
          Upload the PDFs you are actually citing. Ask questions, find research
          gaps, refine your abstract and methodology — every answer grounded in
          your documents, and missing citation support flagged, never faked.
        </p>
        <div className="mt-8">
          <Link
            href="/login"
            className="inline-block rounded-md bg-indigo-950 px-6 py-3 text-sm font-medium text-white hover:bg-indigo-900"
          >
            Sign in / create account
          </Link>
        </div>
        <div className="mt-14 grid gap-6 sm:grid-cols-3 text-left">
          {[
            {
              title: "Evidence-locked chat",
              body: "Answers cite [S1] filename, p. 4 — only from PDFs you uploaded.",
            },
            {
              title: "Research gap finder",
              body: "Gaps derived from your corpus, labelled evidence vs inference.",
            },
            {
              title: "Writing tools",
              body: "Abstract improver and methodology advisor, exportable to Word.",
            },
          ].map((f) => (
            <div
              key={f.title}
              className="rounded-lg border border-stone-200 bg-white p-5"
            >
              <h2 className="font-serif font-semibold text-stone-900">
                {f.title}
              </h2>
              <p className="mt-2 text-sm text-stone-600 leading-relaxed">
                {f.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
