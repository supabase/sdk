import type { Language } from "./types.js";

export interface Repo {
  slug: string;
  language: Language;
}

// The repositories whose sdk-compliance.yaml feeds the matrix. Verify these
// slugs before deploying — org names may change.
export const REPOS: Repo[] = [
  { slug: "supabase/supabase-js", language: "javascript" },
  { slug: "supabase/supabase-flutter", language: "flutter" },
  { slug: "supabase/supabase-py", language: "python" },
  { slug: "supabase/supabase-swift", language: "swift" },
  { slug: "supabase/supabase-csharp", language: "csharp" },
  { slug: "supabase/supabase-go", language: "go" },
  { slug: "supabase/supabase-kt", language: "kotlin" },
];
