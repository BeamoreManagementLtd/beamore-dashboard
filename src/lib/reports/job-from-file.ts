// words in job names that don't pick out one job on their own
const GENERIC = new Set(["school", "schools", "academy", "college", "primary", "secondary", "high", "junior", "infant", "infants", "church", "england", "catholic", "the", "and", "for", "new", "block", "phase", "building", "works", "project", "site", "house", "centre", "center", "court", "road", "street", "lane", "park", "village", "fabric", "build", "trust", "girls", "boys", "grammar", "community", "free", "sixth", "form", "campus", "extension", "refurbishment", "diary", "report"]);

/**
 * The one job the file's name points to, if it names one of the clerk's jobs and no other ("11 - DfE CoW Diary - Bramhall
 * - 30.11.26.docx" is Bramhall High School). The job box keeps the last job chosen, so a Bramhall report was checked as
 * Sandbach and the other way round (Alan Wilcox, 30 Nov 2026).
 */
export function jobFromFileName(fileName: string, jobs: { id: string; name: string }[]) {
  const f = fileName.toLowerCase().replace(/[^a-z0-9']+/g, " ");
  const scored = jobs.map((j) => {
    const words = [...new Set(j.name.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !GENERIC.has(w) && !/^\d+$/.test(w)))];
    return { j, hits: words.filter((w) => new RegExp(`\\b${w}\\b`).test(f)).length };
  }).filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits);
  return scored.length && (scored.length === 1 || scored[0].hits > scored[1].hits) ? scored[0].j : null;
}
