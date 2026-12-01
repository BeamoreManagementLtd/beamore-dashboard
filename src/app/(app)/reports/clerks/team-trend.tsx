import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/server";
import { mondayOf, weekBefore, weekAfter } from "@/lib/reports/weekly-review";

const short = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * The whole team's average report score, week by week (Ronan, 1 Dec 2026: "so we can see how everybody together is
 * improving"), graphed with the figures underneath. Every report marked out of 100 the current way, by upload week.
 */
export async function TeamTrend({ thisWeek, selected, weeks = 12 }: { thisWeek: string; selected: string; weeks?: number }) {
  const admin = createServiceClient();
  let from = thisWeek;
  for (let k = 1; k < weeks; k++) from = weekBefore(from);
  const rows: { uploaded_at: string; score: number; clerk_id: string | null }[] = [];
  for (let p = 0; ; p += 1000) {
    const { data } = await admin.from("reports").select("uploaded_at,score,clerk_id").neq("status", "ignored").not("score", "is", null)
      .eq("fixes->>score_by", "parts").gte("uploaded_at", from).lt("uploaded_at", weekAfter(thisWeek)).order("id").range(p, p + 999);
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const byWeek = new Map<string, { sum: number; n: number; clerks: Set<string> }>();
  for (const r of rows) {
    const w = mondayOf(r.uploaded_at.slice(0, 10));
    const x = byWeek.get(w) ?? { sum: 0, n: 0, clerks: new Set<string>() };
    x.sum += Number(r.score); x.n++; if (r.clerk_id) x.clerks.add(r.clerk_id);
    byWeek.set(w, x);
  }
  // weeks with only a handful of reports marked the current way (before the scoring settled) would swing the line
  const pts = [...byWeek.entries()].filter(([, x]) => x.n >= 5).sort((a, b) => a[0].localeCompare(b[0]))
    .map(([w, x]) => ({ w, avg: x.sum / x.n, n: x.n, clerks: x.clerks.size, partial: w === thisWeek }));
  if (pts.length < 2) return null;

  const W = 720, H = 210, L = 34, R = 16, T = 22, B = 26;
  const lo = Math.max(0, Math.floor((Math.min(...pts.map((p) => p.avg)) - 5) / 5) * 5), hi = Math.min(100, Math.ceil((Math.max(...pts.map((p) => p.avg)) + 5) / 5) * 5);
  const x = (k: number) => L + (k * (W - L - R)) / (pts.length - 1);
  const y = (s: number) => T + (1 - (s - lo) / (hi - lo)) * (H - T - B);
  const full = pts.filter((p) => !p.partial);
  const line = full.map((p, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(p.avg).toFixed(1)}`).join(" ");
  const first = full[0], last = full[full.length - 1];
  const change = Math.round(last.avg) - Math.round(first.avg);
  const grid: number[] = []; for (let g = lo; g <= hi; g += 5) grid.push(g);

  return (
    <section className="panel">
      <h2>Team average score <span className="small muted">every clerk&apos;s reports together, week by week</span></h2>
      <p style={{ margin: 0 }}>
        Week of {short(last.w)}: <b>{Math.round(last.avg)}/100</b> across {last.n} reports from {last.clerks} clerks
        {full.length >= 2 && <> · <span className={change > 0 ? "pos" : change < 0 ? "neg" : "muted"}>{change > 0 ? `up ${change}` : change < 0 ? `down ${-change}` : "no change"}</span> since the week of {short(first.w)} ({Math.round(first.avg)})</>}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Team average report score by week, from ${Math.round(first.avg)} to ${Math.round(last.avg)}`} style={{ maxWidth: W, display: "block" }}>
        {grid.map((g) => (
          <g key={g}>
            <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--line)" strokeWidth="1" />
            <text x={L - 6} y={y(g) + 4} fontSize="11" textAnchor="end" fill="var(--muted)">{g}</text>
          </g>
        ))}
        <path d={line} fill="none" stroke="var(--good)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p, k) => (
          <g key={p.w}>
            {p.partial && k > 0 && <line x1={x(k - 1)} y1={y(pts[k - 1].avg)} x2={x(k)} y2={y(p.avg)} stroke="var(--good)" strokeWidth="2" strokeDasharray="4 4" />}
            <circle cx={x(k)} cy={y(p.avg)} r={p.w === selected ? 6 : 4} fill={p.partial ? "var(--surface)" : "var(--good)"} stroke="var(--surface)" strokeWidth="2">
              <title>{`Week of ${short(p.w)}${p.partial ? " (so far)" : ""}: ${Math.round(p.avg)}/100 from ${p.n} reports, ${p.clerks} clerks`}</title>
            </circle>
            {p.partial && <circle cx={x(k)} cy={y(p.avg)} r="4" fill="none" stroke="var(--good)" strokeWidth="2" />}
            <text x={x(k)} y={y(p.avg) - 10} fontSize="11" textAnchor="middle" fill="var(--ink)" fontWeight={p.w === selected ? 700 : 400}>{Math.round(p.avg)}</text>
            <text x={x(k)} y={H - 6} fontSize="11" textAnchor="middle" fill="var(--muted)">{short(p.w)}</text>
          </g>
        ))}
      </svg>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Week of</th>{pts.map((p) => <th key={p.w} className="num"><Link href={`/reports/clerks?week=${p.w}`}>{short(p.w)}</Link></th>)}</tr></thead>
          <tbody>
            <tr><td className="small">Average</td>{pts.map((p) => <td key={p.w} className="num"><b>{Math.round(p.avg)}</b></td>)}</tr>
            <tr><td className="small">Change</td>{pts.map((p, k) => { const d = k ? Math.round(p.avg) - Math.round(pts[k - 1].avg) : null; return <td key={p.w} className={`num small ${d === null ? "muted" : d > 0 ? "pos" : d < 0 ? "neg" : "muted"}`}>{d === null ? "—" : d > 0 ? `↑ ${d}` : d < 0 ? `↓ ${-d}` : "same"}</td>; })}</tr>
            <tr><td className="small">Reports</td>{pts.map((p) => <td key={p.w} className="num small">{p.n}</td>)}</tr>
            <tr><td className="small">Clerks</td>{pts.map((p) => <td key={p.w} className="num small">{p.clerks}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Average of every report marked out of 100 that week (by upload date). {pts.some((p) => p.partial) ? "The last point, dashed, is this week so far." : ""} Weeks with fewer than 5 marked reports are left out.</p>
    </section>
  );
}
