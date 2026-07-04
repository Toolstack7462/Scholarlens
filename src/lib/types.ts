export type Citation = {
  ref: string;
  documentId: string;
  filename: string;
  pageFrom: number;
  pageTo: number;
};

export type ChatMsg = {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[] | null;
  support?: string | null;
};

export type Doc = {
  id: string;
  filename: string;
  status: "processing" | "ready" | "error";
  error_message: string | null;
  page_count: number | null;
  chunk_count: number | null;
  created_at: string;
};

export type Project = {
  id: string;
  title: string;
  research_question: string | null;
  created_at: string;
};
