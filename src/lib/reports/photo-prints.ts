import "server-only";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readReport, photoStats, photoHashes, isStrongHash } from "./docx.mjs";

type Earlier = { id: string; drive_file_id?: string | null; photo_hashes?: string[] | null };

/**
 * The job's last few reports fingerprinted the new way (photoHashes, 1 Dec 2026), so this week's photos are compared
 * properly against them: reports checked before then only have the old 8x8 fingerprint, which takes fresh wide site shots
 * for template pictures or reused photos (Alan Wilcox, Bramhall 11, 30 Nov 2026). Each one is read from Drive once and the
 * new fingerprints saved on it, so it's only done the first time. Works on `earlier` in place; anything unreadable is
 * left as it was.
 */
export async function strengthenEarlier(admin: SupabaseClient, download: (fileId: string) => Promise<ArrayBuffer | Buffer>, earlier: Earlier[], max = 3) {
  let done = 0;
  for (const e of earlier.slice(0, max + 1)) {
    if (done >= max) break;
    if (!e.drive_file_id || (e.photo_hashes ?? []).some(isStrongHash)) continue;
    try {
      const got = await download(e.drive_file_id);
      const r = await readReport(Buffer.isBuffer(got) ? got : Buffer.from(new Uint8Array(got)));
      const hashes = await photoHashes(r, sharp, await photoStats(r, sharp));
      if (!hashes.length) continue;
      e.photo_hashes = hashes;
      await admin.from("reports").update({ photo_hashes: hashes }).eq("id", e.id);
      done++;
    } catch { /* left with the old fingerprints */ }
  }
  return done;
}
