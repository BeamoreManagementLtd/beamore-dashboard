import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/server";
import { fd, fdt } from "@/lib/format";
import { loadWeek, average, marksLost, practicesMissed, themeOf, mondayOf, lastWeek, weekBefore, weekAfter, weekLabel, type Review, type Issue } from "@/lib/reports/weekly-review";
import { writeClerkSummary, markCalled, saveNotes, undoCalled } from "../actions";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SEV: Record<string, [string, string]> = { high: ["Must check", "bad"], medium: ["Should fix", "warn"], low: ["Minor", "muted"] };

/**
 * One clerk's week (Ronan, 1 Dec 2026): what Andy K reads before calling them. The summary of the main things to go
 * through, their reports and scores, where the marks went across the week, then every issue grouped by theme.
 */
export default async function ClerkWeek({ params, searchParams }: { params: Promise<{ clerkId: string }>; searchParams: Promise<{ week?: string; error?: string; saved?: string }> }) {
  await requireProfile();
  const { clerkId } = await params;
  const { week, error, saved } = await searchParams;
  const t = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const monday = /^\d{4}-\d{2}-\d{2}$/.test(week ?? "") ? mondayOf(week!) : lastWeek(t);
  const admin = createServiceClient();
  const { data: clerk } = await admin.from("clerks").select("id,name,email,phone").eq("id", clerkId).maybeSingle();
  if (!clerk) notFound();
  const [rs, prev, { data: rv }, { data: lastCall }, { data: pre }, { data: staff }] = await Promise.all([
    loadWeek(admin, monday, clerkId),
    loadWeek(admin, weekBefore(monday), clerkId),
    admin.from("clerk_reviews").select("*").eq("clerk_id", clerkId).eq("week_start", monday).maybeSingle(),
    // what was agreed on the last call before this week, to see if it's still coming up
    admin.from("clerk_reviews").select("week_start,called_at,called_by,notes").eq("clerk_id", clerkId).lt("week_start", monday).not("called_at", "is", null).order("week_start", { ascending: false }).limit(1).maybeSingle(),
    admin.from("report_prechecks").select("id,file_name,score,created_at").eq("clerk_id", clerkId).gte("created_at", monday).lt("created_at", weekAfter(monday)).order("created_at"),
    admin.from("profiles").select("id,full_name,email"),
  ]);
  const review = rv as Review | null;
  const who = (id: string | null) => { const s = (staff ?? []).find((x) => x.id === id); return s ? (s.full_name ?? s.email).split(" ")[0] : "someone"; };
  const scored = rs.filter((r) => r.score !== null);
  const avg = average(rs), before = average(prev);
  const lost = marksLost(rs);
  const lostBefore = new Map(marksLost(prev).map((x) => [x.label, x.avgLost]));
  const practices = practicesMissed(rs);
  const stale = !!review?.summary && scored.some((r) => !review.summary_reports.includes(r.id));
  // every issue on the week's reports, grouped by theme, most common theme first
  const groups = new Map<string, { i: Issue; r: (typeof rs)[number] }[]>();
  for (const r of rs) for (const i of r.issues) { const k = themeOf(i); groups.set(k, [...(groups.get(k) ?? []), { i, r }]); }
  const grouped = [...groups.entries()].sort((a, b) => b[1].filter((x) => x.i.severity !== "low").length - a[1].filter((x) => x.i.severity !== "low").length);
  const checkedFiles = new Set((pre ?? []).map((p) => p.file_name)).size;

  return (
    <>
      <p className="small"><Link href="/reports">Reports</Link> · <Link href={`/reports/clerks?week=${monday}`}>Clerk reviews</Link></p>
      <div className="head"><div><h1>{clerk.name}</h1>
        <p>Reports uploaded {weekLabel(monday)}{clerk.phone ? <> · <a href={`tel:${clerk.phone}`}>{clerk.phone}</a></> : null}</p></div>
        <div className="row" style={{ gap: 6 }}>
          <Link className="btn small" href={`/reports/clerks/${clerkId}?week=${weekBefore(monday)}`}>← Week before</Link>
          {monday < mondayOf(t) && <Link className="btn small" href={`/reports/clerks/${clerkId}?week=${weekAfter(monday)}`}>Week after →</Link>}
        </div>
      </div>
      {error && <p className="callout bad">{error}</p>}
      {saved && <p className="callout good">Saved.</p>}

      <div className="tiles">
        <div className="tile"><span className="label">Reports this week</span><span className="big">{rs.length}</span>{rs.length > scored.length && <span className="small muted">{rs.length - scored.length} not checked yet</span>}</div>
        <div className="tile"><span className="label">Average score</span><span className={`big ${avg !== null && avg >= 85 ? "pos" : avg !== null && avg < 70 ? "neg" : ""}`}>{avg ?? "—"}<small className="muted">/100</small></span>
          {avg !== null && before !== null && <span className={`small ${avg > before ? "pos" : avg < before ? "neg" : "muted"}`}>{avg === before ? "Same as" : avg > before ? `Up ${avg - before} on` : `Down ${before - avg} on`} the week before ({before})</span>}</div>
        <div className="tile"><span className="label">AI checker used</span><span className="big">{pre?.length ?? 0}</span><span className="small muted">{pre?.length ? `times, on ${checkedFiles} report${checkedFiles === 1 ? "" : "s"}, before sending` : "Didn't check any reports before sending"}</span></div>
      </div>

      {lastCall && (
        <section className="panel">
          <h2>Last call <span className="small muted">{who(lastCall.called_by)}, {fd(lastCall.called_at)} (week of {fd(lastCall.week_start)})</span></h2>
          <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{lastCall.notes || <span className="muted">No notes were saved.</span>}</p>
          <p className="small muted" style={{ margin: 0 }}>Check whether the same things are still coming up below.</p>
        </section>
      )}

      <section className="panel">
        <h2>Summary to go through</h2>
        {!scored.length ? <p className="empty">No checked reports this week yet.</p> : !review?.summary ? (
          <form action={writeClerkSummary.bind(null, clerkId, monday)}><p className="small muted">Not written yet. It takes about half a minute.</p><button className="btn primary">Write the summary</button></form>
        ) : (
          <>
            <p style={{ margin: 0 }}>{review.summary.overall}</p>
            {!!review.summary.strengths.length && <div><h3 style={{ margin: "4px 0" }}>Doing well</h3><ul style={{ margin: 0 }}>{review.summary.strengths.map((s, k) => <li key={k}>{s}</li>)}</ul></div>}
            {/* against the week before (Ronan, 1 Dec 2026): what they improved, and what was raised then and still isn't sorted */}
            {review.summary.compared && (
              <div className="grid2">
                <div><h3 style={{ margin: "4px 0" }} className="pos">Better than the week before</h3>
                  {review.summary.improved?.length ? <ul style={{ margin: 0 }}>{review.summary.improved.map((s, k) => <li key={k}>{s}</li>)}</ul> : <p className="small muted" style={{ margin: 0 }}>Nothing clearly better yet.</p>}</div>
                <div><h3 style={{ margin: "4px 0" }} className="neg">Still not sorted from the week before</h3>
                  {review.summary.not_addressed?.length ? <ul style={{ margin: 0 }}>{review.summary.not_addressed.map((s, k) => <li key={k}>{s}</li>)}</ul> : <p className="small muted" style={{ margin: 0 }}>Everything raised the week before has been picked up.</p>}</div>
              </div>
            )}
            {review.summary.compared === undefined && prev.some((r) => r.score !== null) && <p className="small muted" style={{ margin: 0 }}>Written before the comparison with the week before was added: write it again to see what they improved and what they still haven&apos;t sorted.</p>}
            {!!review.summary.themes.length && <div><h3 style={{ margin: "4px 0" }}>To go through</h3>
              <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8 }}>{review.summary.themes.map((th, k) => (
                <li key={k}><b>{th.title}</b><div>{th.what}</div><div className="small"><b>Instead:</b> {th.fix}</div>
                  {!!th.reports.length && <div className="small muted">In: {th.reports.join("; ")}</div>}</li>
              ))}</ol></div>}
            <form action={writeClerkSummary.bind(null, clerkId, monday)} className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="small muted">Written {fdt(review.summary_at)}{stale ? ". More reports have been checked since, so it's out of date." : "."}</span>
              <button className={`btn small${stale ? " primary" : ""}`}>Write it again</button>
            </form>
          </>
        )}
      </section>

      <section className="panel">
        <h2>The call</h2>
        {review?.called_at ? (
          <>
            <p className="callout good" style={{ margin: 0 }}>✓ Called by {who(review.called_by)}, {fdt(review.called_at)}.</p>
            <form action={saveNotes.bind(null, clerkId, monday)} className="form">
              <div className="field"><label htmlFor="notes">What was agreed</label><textarea id="notes" name="notes" rows={4} defaultValue={review.notes ?? ""} /></div>
              <div className="row" style={{ gap: 8 }}><button className="btn small">Save notes</button></div>
            </form>
            <form action={undoCalled.bind(null, clerkId, monday)}><button className="btn small">Not called after all</button></form>
          </>
        ) : (
          <form action={markCalled.bind(null, clerkId, monday)} className="form">
            <div className="field"><label htmlFor="notes">What was agreed (optional; it shows on next week&apos;s page)</label><textarea id="notes" name="notes" rows={4} placeholder="e.g. will fill in all 10 health and safety items, and give his own weeks ahead/behind" /></div>
            <div className="row" style={{ gap: 8 }}><button className="btn primary">✓ Called</button></div>
          </form>
        )}
      </section>

      <section className="panel tbl-wrap">
        <h2>Reports this week</h2>
        {!rs.length ? <p className="empty">None uploaded.</p> : (
          <table><thead><tr><th>Report</th><th>Job</th><th>Visit</th><th>Uploaded</th><th className="num">Score</th><th className="num">Points raised</th></tr></thead>
            <tbody>{rs.map((r) => (
              <tr key={r.id}>
                <td className="small"><Link href={`/reports/${r.id}`}>{r.file_name}</Link></td>
                <td className="small">{r.job}</td>
                <td className="small">{fd(r.visit_date)}</td>
                <td className="small">{fd(r.uploaded_at)}</td>
                <td className="num">{r.score === null ? <span className="muted small">not checked</span> : r.byParts ? <b className={r.score >= 85 ? "pos" : r.score < 70 ? "neg" : ""}>{r.score}</b> : <span className="muted" title="Scored the old way">{r.score}*</span>}</td>
                <td className="num small">{r.issues.filter((i) => i.severity !== "low").length}</td>
              </tr>
            ))}</tbody></table>
        )}
      </section>

      {!!lost.length && (
        <section className="panel">
          <h2>Where the marks went <span className="small muted">average lost per report this week; the bar is the share of that part lost</span></h2>
          <table><tbody>{lost.map((x) => (
            <tr key={x.label}>
              <td style={{ width: 220 }}>{x.label}</td>
              <td style={{ width: "40%" }}><div style={{ background: "var(--line)", borderRadius: 4, height: 10 }}><div style={{ width: `${Math.round(x.share * 100)}%`, background: x.share >= 0.3 ? "var(--bad)" : x.share >= 0.1 ? "var(--warn)" : "var(--good)", height: 10, borderRadius: 4 }} /></div></td>
              <td className="num small" style={{ whiteSpace: "nowrap" }}>−{x.avgLost.toFixed(1)} of {x.of}</td>
              <td className="num small" style={{ whiteSpace: "nowrap" }} title="Average lost per report the week before">{(() => { const b = lostBefore.get(x.label); if (b === undefined) return <span className="muted">—</span>; const d = x.avgLost - b;
                return <span className={d < -0.4 ? "pos" : d > 0.4 ? "neg" : "muted"}>{d < -0.4 ? "better" : d > 0.4 ? "worse" : "same"} (−{b.toFixed(1)} before)</span>; })()}</td>
              <td className="small muted">{x.tips[0] ?? ""}</td>
            </tr>
          ))}</tbody></table>
          {!!practices.missed.length && <p className="small" style={{ margin: 0 }}><b>Best practices missed:</b> {practices.missed.map((m) => `${m.label.toLowerCase()} (${m.count} of ${practices.judged})`).join(", ")}</p>}
        </section>
      )}

      {!!grouped.length && (
        <section className="panel">
          <h2>Every point raised, by theme</h2>
          {grouped.map(([theme, xs]) => (
            <details key={theme} open={xs.some((x) => x.i.severity === "high")}>
              <summary><b>{theme}</b> <span className="small muted">{xs.length} point{xs.length === 1 ? "" : "s"} on {new Set(xs.map((x) => x.r.id)).size} report{new Set(xs.map((x) => x.r.id)).size === 1 ? "" : "s"}</span></summary>
              <table className="issues"><tbody>{xs.sort((a, b) => ["high", "medium", "low"].indexOf(a.i.severity) - ["high", "medium", "low"].indexOf(b.i.severity)).map((x, k) => (
                <tr key={k}>
                  <td style={{ verticalAlign: "top" }}><span className={`pill ${SEV[x.i.severity]?.[1] ?? "muted"}`}>{SEV[x.i.severity]?.[0] ?? x.i.severity}</span> {x.i.text}
                    <span className="two small muted"><Link href={`/reports/${x.r.id}`}>{x.r.file_name}</Link></span></td>
                </tr>
              ))}</tbody></table>
            </details>
          ))}
        </section>
      )}
    </>
  );
}
