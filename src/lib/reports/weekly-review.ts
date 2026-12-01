import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AI_MODEL } from "@/lib/portal/read-document";
import type { ScorePart } from "@/lib/reports/score";
import { STANDARDS, STANDARD_KEYS, type StandardKey, type StandardsMet } from "@/lib/reports/standards";

/**
 * Weekly clerk reviews (Ronan, 1 Dec 2026): clerks were getting too many emails from the office about each report, so
 * the per-report "Email to the clerk" went. Instead Andy K calls each clerk about their week: their reports (Monday to
 * Sunday, by when they were uploaded), the score of each, where the marks went across the week, and one short summary
 * of the main things to go through, written by the AI from every issue and suggestion on that week's reports.
 */

export type Issue = { severity: "high" | "medium" | "low"; kind?: string; text: string; near?: string | null; page?: number | null };
export type WeekReport = {
  id: string; clerk_id: string; file_name: string; status: string; kind: string | null; visit_date: string | null; uploaded_at: string;
  score: number | null; issues: Issue[]; clerk_points: string[]; parts: ScorePart[]; standards: StandardsMet | null; byParts: boolean; job: string;
};
export type Summary = {
  overall: string; strengths: string[]; themes: { title: string; what: string; fix: string; reports: string[] }[];
  /** against the week before (Ronan, 1 Dec 2026): what they've got better at, and what was raised then and still isn't sorted */
  improved?: string[]; not_addressed?: string[]; compared?: boolean;
};
/** The week before, to compare against: its reports, its summary if one was written, and what was agreed on the call. */
export type PrevWeek = { rs: WeekReport[]; summary: Summary | null; notes: string | null };
export type Review = { clerk_id: string; week_start: string; summary: Summary | null; summary_at: string | null; summary_reports: string[]; called_at: string | null; called_by: string | null; notes: string | null };

const day = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
/** The Monday of the week a date (yyyy-mm-dd) falls in. */
export const mondayOf = (d: string) => { const w = new Date(d + "T12:00:00Z").getUTCDay(); return day(d, -((w + 6) % 7)); };
export const weekAfter = (monday: string) => day(monday, 7);
export const weekBefore = (monday: string) => day(monday, -7);
/** Last week: the week Andy reviews on Monday. */
export const lastWeek = (todayIso: string) => weekBefore(mondayOf(todayIso));
export const weekLabel = (monday: string) => {
  const f = (d: string, y = false) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(y ? { year: "numeric" } : {}), timeZone: "UTC" });
  return `${f(monday)} to ${f(day(monday, 6), true)}`;
};

/** Every clerk's reports uploaded that week (skipped ones left out), newest last. */
export async function loadWeek(admin: SupabaseClient, monday: string, clerkId?: string): Promise<WeekReport[]> {
  let q = admin.from("reports").select("id,clerk_id,file_name,status,kind,visit_date,uploaded_at,score,issues,clerk_points,fixes,project_folder_name,projects(name)")
    .not("clerk_id", "is", null).neq("status", "ignored").gte("uploaded_at", monday).lt("uploaded_at", weekAfter(monday)).order("uploaded_at");
  if (clerkId) q = q.eq("clerk_id", clerkId);
  const { data } = await q;
  return (data ?? []).map((r) => {
    const f = (r.fixes ?? {}) as { score_parts?: ScorePart[]; standards?: StandardsMet | null; score_by?: string };
    return {
      id: r.id, clerk_id: r.clerk_id as string, file_name: r.file_name, status: r.status, kind: r.kind, visit_date: r.visit_date, uploaded_at: r.uploaded_at,
      score: typeof r.score === "number" ? r.score : null, issues: (r.issues ?? []) as Issue[], clerk_points: (r.clerk_points ?? []) as string[],
      parts: f.score_parts ?? [], standards: f.standards ?? null, byParts: f.score_by === "parts",
      job: (r.projects as unknown as { name?: string } | null)?.name ?? r.project_folder_name ?? "",
    };
  });
}

/** Average score over the reports marked the current way (out of 100, by parts). */
export function average(rs: WeekReport[]) {
  const s = rs.filter((r) => r.score !== null && r.byParts);
  return s.length ? Math.round(s.reduce((n, r) => n + (r.score ?? 0), 0) / s.length) : null;
}

/**
 * Where the marks went across the week: for each part of the score, the average marks lost per report, worst share of
 * the part first (quality is out of 40 and the rest out of 10, so ranking by marks alone always put quality top).
 */
export function marksLost(rs: WeekReport[]) {
  const by = new Map<string, { label: string; of: number; lost: number; n: number; tips: string[] }>();
  for (const r of rs.filter((x) => x.byParts)) for (const p of r.parts) {
    const x = by.get(p.label) ?? { label: p.label, of: p.of, lost: 0, n: 0, tips: [] };
    x.lost += Math.max(0, p.of - p.got); x.n++;
    if (p.got < p.of && p.improve && x.tips.length < 3 && !x.tips.includes(p.improve)) x.tips.push(p.improve);
    by.set(p.label, x);
  }
  return [...by.values()].map((x) => ({ ...x, avgLost: x.n ? x.lost / x.n : 0, share: x.n ? x.lost / x.n / x.of : 0 })).sort((a, b) => b.share - a.share || b.avgLost - a.avgLost);
}

/** Which of the team's best practices were missed, and on how many of the week's reports. */
export function practicesMissed(rs: WeekReport[]) {
  const n: Partial<Record<StandardKey, number>> = {};
  let judged = 0;
  for (const r of rs) if (r.standards) { judged++; for (const k of STANDARD_KEYS) if (r.standards[k] === false) n[k] = (n[k] ?? 0) + 1; }
  return { judged, missed: (Object.entries(n) as [StandardKey, number][]).sort((a, b) => b[1] - a[1]).map(([k, c]) => ({ key: k, label: STANDARDS[k].label, count: c })) };
}

/** The issue's theme, for grouping the full list (the checker's own kinds, in plain words). */
export function themeOf(i: Issue) {
  if (/^Health and safety:/i.test(i.text)) return "Health and safety items";
  if (/^Issues tracker/i.test(i.text) || /\btracker\b/i.test(i.text)) return "Issues tracker";
  const k = (i.kind ?? "other").toLowerCase();
  return ({ programme: "Progress vs programme", photos: "Photos", vague: "Detail and what was checked", copied: "Copied from the last report", blank: "Boxes left blank", names: "Names and details", dates: "Dates", numbering: "Report numbering", "follow-up": "Following up earlier items", safety: "Health and safety", template: "Report template", spelling: "Spelling and grammar" } as Record<string, string>)[k] ?? "Other points";
}

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["overall", "strengths", "themes", "improved", "not_addressed"],
  properties: {
    improved: { type: "array", items: { type: "string" }, description: "Things raised the week before that are better this week, each with the evidence (empty if there was no week before)" },
    not_addressed: { type: "array", items: { type: "string" }, description: "Things raised the week before (or agreed on the call) that still aren't sorted this week, each with an example (empty if there was no week before)" },
    overall: { type: "string", description: "Two or three plain sentences: how the week's reports went overall, for Andy to open the call with" },
    strengths: { type: "array", items: { type: "string" }, description: "One to three things the clerk did well this week, specific" },
    themes: {
      type: "array", description: "The main things to go through, most marks lost first; three to five at most",
      items: {
        type: "object", additionalProperties: false, required: ["title", "what", "fix", "reports"],
        properties: {
          title: { type: "string", description: "A few words, e.g. 'Health and safety items taken out'" },
          what: { type: "string", description: "What keeps happening, with a short real example from the reports" },
          fix: { type: "string", description: "What to do instead, in one or two sentences" },
          reports: { type: "array", items: { type: "string" }, description: "The file names of the reports it was in" },
        },
      },
    },
  },
};

/** The AI's summary of one clerk's week: the patterns that cost them marks, not one-off slips. */
export async function writeSummary(clerkName: string, monday: string, rs: WeekReport[], prev?: PrevWeek): Promise<Summary> {
  const lost = marksLost(rs);
  const pscored = (prev?.rs ?? []).filter((r) => r.score !== null);
  const before = !pscored.length ? "" : [
    `# The week before (${weekLabel(weekBefore(monday))}): ${pscored.length} report${pscored.length === 1 ? "" : "s"}, average ${average(pscored) ?? "not scored"}`,
    `Where the marks went then (average lost per report): ${marksLost(pscored).filter((x) => x.avgLost >= 0.5).map((x) => `${x.label} ${x.avgLost.toFixed(1)} of ${x.of}`).join("; ") || "very little"}.`,
    ...(prev?.notes ? [`Agreed with the clerk on the call: ${prev.notes}`] : []),
    ...(prev?.summary?.themes?.length
      ? ["What was to be gone through with them:", ...prev.summary.themes.map((t) => `- ${t.title}: ${t.what}`)]
      : ["Main points raised on those reports:", ...pscored.flatMap((r) => r.issues.filter((i) => i.severity !== "low").slice(0, 6).map((i) => `- ${r.file_name}: ${i.text}`)).slice(0, 40)]),
  ].join("\n");
  const lines = rs.map((r) => [
    `## ${r.file_name} (${r.job}${r.visit_date ? `, visit ${r.visit_date}` : ""}): score ${r.score ?? "not checked yet"}`,
    ...r.parts.filter((p) => p.got < p.of).map((p) => `- ${p.label} ${p.got}/${p.of}: ${p.note}${p.improve ? `. ${p.improve}` : ""}`),
    ...r.issues.filter((i) => i.severity !== "low").map((i) => `- Issue (${i.severity}): ${i.text}`),
    ...r.clerk_points.map((t) => `- Suggestion: ${t}`),
  ].join("\n")).join("\n\n");
  const prompt = `Andy looks after Beamore Management's clerks of works. He's about to phone ${clerkName} to go through the reports they sent the week of ${weekLabel(monday)}, instead of the office emailing them about each report. Below is everything the report checker found on each of that week's reports.

Write a short summary Andy can read in a minute before the call:
- overall: two or three sentences on how the week went.
- strengths: one to three specific things done well.
- themes: the three to five main things to go through, the ones that cost the most marks or come up on more than one report, most important first. Leave out one-off small slips. Each with a short real example from the reports and what to do instead.
- improved: compared with the week before (below), what they've got better at, each with the evidence. Empty if there's no week before.
- not_addressed: what was raised the week before (or agreed on the call) and still isn't sorted this week, each with an example. Empty if there's no week before. Only count something as not addressed if this week's reports show it again.

Where the marks went across the week (average lost per report): ${lost.filter((x) => x.avgLost >= 0.5).map((x) => `${x.label} ${x.avgLost.toFixed(1)} of ${x.of}`).join("; ") || "very little"}.

Plain UK English, friendly and practical, no jargon, no bold or bullet symbols in the text. Don't name other clerks.

# This week

${lines}

${before || "(No reports the week before to compare with.)"}`;
  const res = await new Anthropic().messages.create({
    model: AI_MODEL, max_tokens: 2500,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: prompt }],
  } as Anthropic.MessageCreateParamsNonStreaming);
  const t = res.content.find((b) => b.type === "text");
  if (!t || t.type !== "text") throw new Error("No summary came back");
  const s = JSON.parse(t.text) as Summary;
  return { overall: s.overall ?? "", strengths: (s.strengths ?? []).slice(0, 3), themes: (s.themes ?? []).slice(0, 5), improved: pscored.length ? (s.improved ?? []).slice(0, 5) : [], not_addressed: pscored.length ? (s.not_addressed ?? []).slice(0, 5) : [], compared: !!pscored.length };
}

/** Writes (or writes again) one clerk's summary for a week and saves it. */
export async function saveSummary(admin: SupabaseClient, clerkId: string, monday: string) {
  const [{ data: c }, rs, prs, { data: pr }] = await Promise.all([
    admin.from("clerks").select("name").eq("id", clerkId).single(), loadWeek(admin, monday, clerkId), loadWeek(admin, weekBefore(monday), clerkId),
    admin.from("clerk_reviews").select("summary,notes").eq("clerk_id", clerkId).eq("week_start", weekBefore(monday)).maybeSingle(),
  ]);
  const scored = rs.filter((r) => r.score !== null);
  if (!scored.length) return null;
  const summary = await writeSummary(c?.name ?? "the clerk", monday, scored, { rs: prs, summary: (pr?.summary ?? null) as Summary | null, notes: pr?.notes ?? null });
  const { error } = await admin.from("clerk_reviews").upsert({ clerk_id: clerkId, week_start: monday, summary, summary_at: new Date().toISOString(), summary_reports: scored.map((r) => r.id), updated_at: new Date().toISOString() }, { onConflict: "clerk_id,week_start" });
  if (error) throw new Error(error.message);
  return summary;
}

/**
 * Monday mornings (from the report-check job): last week's summary for every clerk who sent reports, written ahead
 * of Andy's calls, a few per run so the job stays within its time.
 */
export async function writeWeekSummaries(admin: SupabaseClient, todayIso: string, budgetMs = 60_000) {
  if (!process.env.ANTHROPIC_API_KEY || budgetMs <= 0) return 0;
  const monday = lastWeek(todayIso);
  const rs = (await loadWeek(admin, monday)).filter((r) => r.score !== null);
  const clerks = [...new Set(rs.map((r) => r.clerk_id))];
  if (!clerks.length) return 0;
  const { data: done } = await admin.from("clerk_reviews").select("clerk_id").eq("week_start", monday).not("summary", "is", null);
  const have = new Set((done ?? []).map((d) => d.clerk_id));
  const start = Date.now();
  let n = 0;
  for (const id of clerks) {
    if (have.has(id)) continue;
    if (Date.now() - start > budgetMs) break;
    await saveSummary(admin, id, monday).then(() => n++).catch(() => undefined);
  }
  return n;
}
