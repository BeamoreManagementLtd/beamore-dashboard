"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/server";
import { saveSummary } from "@/lib/reports/weekly-review";

const back = (clerkId: string, week: string, extra = "") => `/reports/clerks/${clerkId}?week=${week}${extra}`;
const okWeek = (w: string) => /^\d{4}-\d{2}-\d{2}$/.test(w);

/** Writes the AI summary of the clerk's week (again, if reports have come in since). */
export async function writeClerkSummary(clerkId: string, week: string) {
  await requireProfile();
  if (!okWeek(week)) redirect("/reports/clerks");
  let problem: string | null = null;
  try {
    if (!(await saveSummary(createServiceClient(), clerkId, week))) problem = "No checked reports that week to summarise";
  } catch (e) {
    problem = e instanceof Error ? e.message : "Couldn't write the summary";
  }
  revalidatePath(`/reports/clerks/${clerkId}`);
  redirect(back(clerkId, week, problem ? `&error=${encodeURIComponent(problem)}` : ""));
}

/** "Called": Andy has gone through the week with the clerk; notes on what was agreed show on the next week too. */
export async function markCalled(clerkId: string, week: string, form: FormData) {
  const me = await requireProfile();
  if (!okWeek(week)) redirect("/reports/clerks");
  const notes = String(form.get("notes") ?? "").trim().slice(0, 4000) || null;
  const { error } = await createServiceClient().from("clerk_reviews").upsert(
    { clerk_id: clerkId, week_start: week, called_at: new Date().toISOString(), called_by: me.id, notes, updated_at: new Date().toISOString() },
    { onConflict: "clerk_id,week_start" });
  if (error) redirect(back(clerkId, week, `&error=${encodeURIComponent(error.message)}`));
  revalidatePath("/reports/clerks");
  redirect(back(clerkId, week, "&saved=1"));
}

/** Saves changed notes without changing when the call was. */
export async function saveNotes(clerkId: string, week: string, form: FormData) {
  await requireProfile();
  if (!okWeek(week)) redirect("/reports/clerks");
  const notes = String(form.get("notes") ?? "").trim().slice(0, 4000) || null;
  await createServiceClient().from("clerk_reviews").update({ notes, updated_at: new Date().toISOString() }).eq("clerk_id", clerkId).eq("week_start", week);
  redirect(back(clerkId, week, "&saved=1"));
}

/** Not called after all (ticked by mistake). */
export async function undoCalled(clerkId: string, week: string) {
  await requireProfile();
  if (!okWeek(week)) redirect("/reports/clerks");
  await createServiceClient().from("clerk_reviews").update({ called_at: null, called_by: null, updated_at: new Date().toISOString() }).eq("clerk_id", clerkId).eq("week_start", week);
  revalidatePath("/reports/clerks");
  redirect(back(clerkId, week));
}
