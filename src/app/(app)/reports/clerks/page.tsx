import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/server";
import { fd } from "@/lib/format";
import { TeamTrend } from "./team-trend";
import { loadWeek, average, marksLost, mondayOf, lastWeek, weekBefore, weekAfter, weekLabel, type Review } from "@/lib/reports/weekly-review";

export const dynamic = "force-dynamic";

/**
 * Clerk reviews (Ronan, 1 Dec 2026): each clerk's week of reports on one line, lowest average score first, so Andy K
 * can work down the list calling each clerk to go through their week (instead of emails about every report).
 */
export default async function ClerkReviews({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  await requireProfile();
  const { week } = await searchParams;
  const t = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const monday = /^\d{4}-\d{2}-\d{2}$/.test(week ?? "") ? mondayOf(week!) : lastWeek(t);
  const thisWeek = mondayOf(t);
  const admin = createServiceClient();
  const [rs, prev, { data: reviews }, { data: pre }, { data: staff }] = await Promise.all([
    loadWeek(admin, monday),
    loadWeek(admin, weekBefore(monday)),
    admin.from("clerk_reviews").select("clerk_id,week_start,summary,summary_at,summary_reports,called_at,called_by,notes").eq("week_start", monday),
    admin.from("report_prechecks").select("clerk_id").gte("created_at", monday).lt("created_at", weekAfter(monday)),
    admin.from("profiles").select("id,full_name,email"),
  ]);
  const ids = [...new Set(rs.map((r) => r.clerk_id))];
  const { data: clerks } = ids.length ? await admin.from("clerks").select("id,name").in("id", ids) : { data: [] as { id: string; name: string }[] };
  const nameOf = (id: string) => clerks?.find((c) => c.id === id)?.name ?? "Unknown";
  const who = (id: string | null) => { const s = (staff ?? []).find((x) => x.id === id); return s ? (s.full_name ?? s.email).split(" ")[0] : ""; };

  const rows = ids.map((id) => {
    const mine = rs.filter((r) => r.clerk_id === id);
    const before = average(prev.filter((r) => r.clerk_id === id));
    const avg = average(mine);
    const worst = marksLost(mine)[0];
    const rv = (reviews ?? []).find((x) => x.clerk_id === id) as Review | undefined;
    const fresh = !!rv?.summary && mine.filter((r) => r.score !== null).every((r) => rv.summary_reports.includes(r.id));
    return { id, name: nameOf(id), n: mine.length, scored: mine.filter((r) => r.score !== null).length, avg, before, worst: worst && worst.share >= 0.1 ? worst : null, checks: (pre ?? []).filter((p) => p.clerk_id === id).length, rv, fresh };
  }).sort((a, b) => (a.avg ?? 101) - (b.avg ?? 101) || a.name.localeCompare(b.name));
  const called = rows.filter((r) => r.rv?.called_at).length;

  return (
    <>
      <p className="small"><Link href="/reports">Reports</Link></p>
      <div className="head"><div><h1>Clerk reviews</h1>
        <p>Reports uploaded {weekLabel(monday)}{monday === thisWeek ? " (this week, so far)" : ""}. Open a clerk to see their reports, scores and a summary of what to go through with them.</p></div>
        <div className="row" style={{ gap: 6 }}>
          <Link className="btn small" href={`/reports/clerks?week=${weekBefore(monday)}`}>← Week before</Link>
          {monday < thisWeek && <Link className="btn small" href={`/reports/clerks?week=${weekAfter(monday)}`}>Week after →</Link>}
        </div>
      </div>
      <TeamTrend thisWeek={thisWeek} selected={monday} />
      <section className="panel tbl-wrap">
        {!rows.length ? <p className="empty">No reports uploaded that week.</p> : (
          <>
            <p className="small muted" style={{ margin: 0 }}>{called} of {rows.length} clerk{rows.length === 1 ? "" : "s"} called about this week. Lowest average score first.</p>
            <table>
              <thead><tr><th>Clerk</th><th className="num">Reports</th><th className="num" title="Average score out of 100 this week">Average</th><th className="num" title="Against their average the week before">Change</th><th>Losing most marks on</th><th className="num" title="Times they used the AI checker before sending, this week">AI checks</th><th>Summary</th><th>Call</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/reports/clerks/${r.id}?week=${monday}`}><b>{r.name}</b></Link></td>
                  <td className="num">{r.n}{r.scored < r.n ? <span className="muted small"> ({r.n - r.scored} not checked)</span> : null}</td>
                  <td className={`num ${r.avg !== null && r.avg >= 85 ? "pos" : r.avg !== null && r.avg < 70 ? "neg" : ""}`}><b>{r.avg ?? "—"}</b></td>
                  <td className={`num small ${r.avg !== null && r.before !== null ? (r.avg > r.before ? "pos" : r.avg < r.before ? "neg" : "muted") : "muted"}`}>{r.avg !== null && r.before !== null ? (r.avg === r.before ? "same" : `${r.avg > r.before ? "↑" : "↓"} ${Math.abs(r.avg - r.before)}`) : "—"}</td>
                  <td className="small">{r.worst ? `${r.worst.label} (−${r.worst.avgLost.toFixed(1)} of ${r.worst.of})` : "—"}</td>
                  <td className="num">{r.checks || <span className="muted">0</span>}</td>
                  <td className="small">{r.rv?.summary ? (r.fresh ? <span className="pill good">Ready</span> : <span className="pill warn" title="Reports have been checked since it was written: open the clerk to write it again">Out of date</span>) : r.scored ? <span className="muted">Not written yet</span> : "—"}</td>
                  <td className="small">{r.rv?.called_at ? <span className="pill good">✓ {who(r.rv.called_by)} {fd(r.rv.called_at)}</span> : <span className="pill warn">To call</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </>
        )}
      </section>
      <p className="small muted">A week runs Monday to Sunday, by when the report was uploaded. Scores are out of 100, marked on the report as the clerk sent it, before any corrections. Summaries for last week are written on Monday morning; for this week, open a clerk and write it.</p>
    </>
  );
}
