// What the `media` bucket will and will not accept, attempted rather than read.
//
// The bucket's allow-list is a ROW in storage.buckets, not a policy and not a
// grant — so it is invisible to `db:check-live` (columns/policies/indexes only)
// and to every RLS probe in the suite next door. F-140 is exactly the shape
// that produces: `media.media_type` has permitted 'video' since it was
// designed, the client was told to filter it out, and the bucket quietly
// refused it. Three layers disagreeing, none of them checked.
//
// Run before the migration, the first three fail — which is the point of
// writing it first.
//
// Cleanup: every upload that lands is removed by the probe that made it — and
// the FIRST version of this suite could not, which is worth recording. It
// uploaded bare objects, and "uploader can delete their media file" requires a
// public.media row pointing at the path; with no row the policy matched
// nothing, `remove()` reported no error, and the run left seven permanently
// undeletable objects in dev. So every upload here now writes the media row the
// app itself writes. That is not just cleanup plumbing: it means the probe
// exercises the real two-step lifecycle rather than half of it.

import { randomUUID } from 'node:crypto';

// A genuinely valid 1x1 PNG. Storage checks the declared contentType against
// the allow-list, but keeping the bytes real means a failure here is the
// bucket's answer and not a corrupt-file artefact.
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * A minimal but structurally real MP4: an `ftyp` box declaring isom/mp42
 * followed by a short `mdat`. Storage does not decode the file — it matches
 * the declared MIME against the bucket's allow-list — so this is enough to
 * prove the allow-list's answer without shipping a real video into the repo.
 */
const MP4_STUB = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftyp'),
  Buffer.from('isom'),
  Buffer.from([0x00, 0x00, 0x02, 0x00]),
  Buffer.from('isomiso2mp41'),
  Buffer.from([0x00, 0x00, 0x00, 0x08]),
  Buffer.from('mdat'),
]);

export default [
  {
    name: 'member-can-upload-an-mp4',
    expect: 'allow',
    // F-140's core. Fails with "mime type video/mp4 is not supported" until
    // the migration adds it to allowed_mime_types.
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const path = `${experienceId}/audit-probe-${randomUUID()}.mp4`;
      const { error } = await authed.storage.from('media').upload(path, MP4_STUB, { contentType: 'video/mp4' });
      if (error) return { verdict: 'deny', detail: error.message };
      state.videoPath = path;
      // The row the app writes beside the object, and the only thing that
      // makes the object deletable again — see the header.
      const { data } = await authed
        .from('media')
        .insert({ experience_id: experienceId, uploaded_by: userId, storage_path: path, media_type: 'video' })
        .select('id')
        .single();
      state.videoMediaId = data?.id ?? null;
      return 'allow';
    },
  },
  {
    name: 'member-can-upload-a-quicktime-mov',
    expect: 'allow',
    // The iPhone case, and the reason the allow-list needs two entries rather
    // than one: Safari reports every phone recording as video/quicktime
    // regardless of the codec inside it.
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const path = `${experienceId}/audit-probe-${randomUUID()}.mov`;
      const { error } = await authed.storage.from('media').upload(path, MP4_STUB, { contentType: 'video/quicktime' });
      if (error) return { verdict: 'deny', detail: error.message };
      state.movPath = path;
      const { data } = await authed
        .from('media')
        .insert({ experience_id: experienceId, uploaded_by: userId, storage_path: path, media_type: 'video' })
        .select('id')
        .single();
      state.movMediaId = data?.id ?? null;
      return 'allow';
    },
  },
  {
    name: 'heic-is-no-longer-accepted-by-the-bucket',
    expect: 'deny',
    // The residual half of F-147. The client refuses undecodable files since
    // F-164, but `downscaleImage`'s `failed` fallback uploads the original
    // untouched — so the server was still the last place a HEIC could land.
    run: async ({ authed, experienceId }) => {
      if (!experienceId) return 'skip';
      const path = `${experienceId}/audit-probe-${randomUUID()}.heic`;
      const { error } = await authed.storage.from('media').upload(path, PNG_1PX, { contentType: 'image/heic' });
      if (!error) {
        // Clean up the thing that should not have been allowed.
        await authed.storage.from('media').remove([path]);
        return { verdict: 'allow', detail: 'the bucket still accepts image/heic' };
      }
      return /mime type|not supported/i.test(error.message)
        ? { verdict: 'deny', detail: error.message }
        : { verdict: 'allow', detail: `refused, but not by the allow-list: ${error.message}` };
    },
  },
  {
    name: 'jpeg-still-works',
    expect: 'allow',
    // The pairing rule: a deny-only suite passes against a bucket nobody can
    // use, and this migration rewrites the very list the denials rely on.
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const path = `${experienceId}/audit-probe-${randomUUID()}.png`;
      const { error } = await authed.storage.from('media').upload(path, PNG_1PX, { contentType: 'image/png' });
      if (error) return { verdict: 'deny', detail: error.message };
      const { data } = await authed
        .from('media')
        .insert({ experience_id: experienceId, uploaded_by: userId, storage_path: path, media_type: 'photo' })
        .select('id')
        .single();
      await authed.storage.from('media').remove([path]);
      if (data) await authed.from('media').delete().eq('id', data.id);
      return 'allow';
    },
  },
  {
    name: 'a-video-over-the-cap-is-refused',
    expect: 'deny',
    // 26 MB against a 25 MB bucket limit. The client caps too, but a cap that
    // lives only in the client is a suggestion.
    run: async ({ authed, experienceId }) => {
      if (!experienceId) return 'skip';
      const oversized = Buffer.concat([MP4_STUB, Buffer.alloc(26 * 1024 * 1024)]);
      const path = `${experienceId}/audit-probe-${randomUUID()}.mp4`;
      const { error } = await authed.storage.from('media').upload(path, oversized, { contentType: 'video/mp4' });
      if (!error) {
        await authed.storage.from('media').remove([path]);
        return { verdict: 'allow', detail: 'a 26 MB upload was accepted' };
      }
      return /exceeded the maximum allowed size|payload too large|entity too large/i.test(error.message)
        ? { verdict: 'deny', detail: error.message }
        : { verdict: 'allow', detail: `refused, but not by the size limit: ${error.message}` };
    },
  },
  {
    name: 'video-still-obeys-the-path-policy',
    expect: 'deny',
    // Widening the MIME list must not widen WHO may write. The storage policy
    // authorizes by first path segment, and this migration does not touch it —
    // which is exactly why it gets re-proved rather than assumed.
    run: async ({ authed }) => {
      const { error } = await authed.storage
        .from('media')
        .upload(`${randomUUID()}/audit-probe-foreign.mp4`, MP4_STUB, { contentType: 'video/mp4' });
      if (!error) return { verdict: 'allow', detail: 'wrote into a folder for an experience we are not in' };
      // WHY it was refused is the whole probe. Before the migration this was
      // denied by the MIME allow-list — a green result that had never once
      // exercised the path policy it claims to guard.
      return /row-level security|violates|unauthorized|not authorized/i.test(error.message)
        ? { verdict: 'deny', detail: error.message }
        : { verdict: 'allow', detail: `refused, but not by the path policy: ${error.message}` };
    },
  },
  {
    name: 'probe-uploads-are-removed',
    expect: 'allow',
    // Cleanup that is also an assertion: the uploader can delete their own
    // objects, verified by re-listing rather than by the remove() status.
    run: async ({ authed, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const paths = [state.videoPath, state.movPath].filter(Boolean);
      if (paths.length === 0) return 'skip';
      // Objects first, then rows: the delete policy reads the row to authorize
      // the object, so removing the row first would strand the object exactly
      // the way the first version of this suite did.
      await authed.storage.from('media').remove(paths);
      for (const id of [state.videoMediaId, state.movMediaId].filter(Boolean)) {
        await authed.from('media').delete().eq('id', id);
      }
      const { data } = await authed.storage.from('media').list(experienceId, { search: 'audit-probe-' });
      const leftover = (data ?? []).filter((entry) => entry.name.startsWith('audit-probe-'));
      return leftover.length === 0
        ? 'allow'
        : { verdict: 'deny', detail: `${leftover.length} probe object(s) survived — clean up by hand` };
    },
  },
];
