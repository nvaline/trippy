# Timeline, uploads and stored media

The photo/video timeline, the upload path, the `media` bucket, signed URLs, and everything that
counts or deletes stored bytes.

Full story: `docs/build-log/2026-08.md` — "Video shipped the same day", "trippy is installable",
"Stored bytes are counted and bounded", "A trip's cover is now one of its own photos", "The timeline
FAB asks camera-or-library", "A trip can be created with a cover photo".

## The upload path

`photo-upload.ts` holds the downscale, the decode gate and the thumbnail. It was extracted from
`TimelinePhotoStore` so the create-a-trip form could reuse it: that store is provided at the
experience shell and reads `ExperienceContext`, so it is unreachable from a page where no experience
exists yet. Nothing about those three steps was ever shell-specific — they were only *hosted* there.

- **The poster extractor is the decodability gate** (`video-poster.ts`). A video that cannot yield a
  frame cannot play, so it is refused before a byte uploads. It proves the file plays *here* and
  nothing more — Safari decodes HEVC `.mov` and Chrome largely does not (F-265), which is why the
  viewer warns as well.
- **Refusals happen at PICK time** — wrong type, over the limit, or undecodable — because
  discovering any of them after the trip exists leaves nothing to do but apologise. The decode
  doubles as the preview, so it costs nothing extra.
- **`uploadPhotos` writes storage first and inserts rows in one batch at the end** (F-167). A
  refusal aborts the statement and orphans the batch, which is acceptable *only* because the sweeper
  collects aged orphans daily.

## The bucket is a row, not a schema object

`media`'s allow-list, size limit and public flag live in `storage.buckets`, so **`db:check-live`
cannot see them** — that scope gap is why `audit:probe:media` exists.

`image/heic` is out; `video/mp4` and `video/quicktime` are in. The size limit is a storage decision,
not a UX one: the free tier is 1 GB, a downscaled photo costs ~194 kB, and **egress bites before
storage does** — 5 GB/month is one 25 MB video watched 200 times.

`scripts/promised-capabilities.test.mjs` is a biconditional over this: the bucket accepts video *iff*
the welcome screen promises it, the picker offers what the bucket takes, and no query filters the
stream. It exists because an earlier guard *forbade* the word "video" while video was unbuilt, and
so inverted into a guard against telling the truth the moment it shipped.

**It also hard-codes that the `accept=` file input lives in `timeline-tab.component.html`**, which
is why the camera FAB could not be hoisted into the shell during design 1d, and why the camera input
carries the bucket's full accept list rather than `image/*`.

## Signed URLs

`SIGNED_URL_TTL_SECONDS` is **one hour, and it is a revocation window rather than a UX setting**. A
signed URL is a bearer capability — it keeps working after sign-out, after removal, after account
deletion — so the constant answers "how long does someone who just lost access keep working links to
the group's photos", and there are three one-tap ways to lose access.

`scripts/signed-url-ttl.test.mjs` pins the value with F-189 in the failure message. What keeps
`[src]` stable across re-signs is path memoisation with a half-life re-sign (F-165), not the TTL.

**Repairs allow one attempt per path.** An expired URL and a revoked one are the same failure from
the client, and the revoked case must settle rather than loop.

## Counting and deleting bytes

- **Three definer functions over `storage.objects`** plus a 500 MB per-experience ceiling. The
  trip-level counter **checks membership inside itself** — a definer function never passes through a
  policy, so that predicate is the entire boundary. The two that list across experiences are
  `service_role` only.
- **The cap fires after the bytes are spent**, which is a compromise, not an oversight: a check
  inside a `storage.objects` INSERT policy would stop them earlier but runs once per object on the
  most bug-prone surface here. The client checks first and **fails open**;
  `scripts/storage-cap.test.mjs` pins both copies of the number, since a client limit *above* the
  server's is the silent direction.
- **`storage.objects` cannot be deleted from SQL** — the platform raises *"Use the Storage API
  instead"* — and an orphaned object is undeletable by any *client*, because the delete policy needs
  a `media` row the orphan lacks. Only the service role can remove one, which is the whole reason
  `storage-sweep` exists.
- **Testing a 500 MB cap does not need 500 MB**: insert a `storage.objects` row *declaring* a large
  size, which is the trigger's actual input. Note such a row can be inserted from SQL but **not
  deleted** from SQL, and a `Blob` with no `type` is refused as `application/octet-stream` whatever
  `contentType` says.
- **Storage is cleared by the CLIENT before account deletion**, because SQL cannot see storage
  objects. The gap between the two steps is covered by the sweeper.

## Covers

`cover_media_id` references `media`, and `set_experience_cover()` checks the creator **and** that the
media belongs to that experience — the second clause is the one that matters, since without it the
cover column is a way to read across an experience boundary.

**A cover IS a timeline photo, necessarily.** There is no cover-only image without a schema change,
and inventing one would mean a second storage path that the sweeper, the storage meter and the
delete cascade all know nothing about.

**The empty state renders no `<img>` at all** — that is the design, not a detail. Pointing the same
tag at a bundled default would look identical in a screenshot and still be wrong. A CSS gradient
from the experience id, hue only.

**Adding `cover_media_id` silently re-shaped an existing embed**: PostgREST turned `media ( count )`
from a to-many count into a to-one join the moment a second FK to `media` appeared. Both embeds are
disambiguated by constraint name now, and the migration **names the constraint explicitly** — that
name is load-bearing for the client.

## Assets ship whether or not anything references them

`angular.json` copies `public/` and `src/assets/` **wholesale**, so "is it used?" is the wrong
question. `scripts/asset-weight.test.mjs` therefore walks the filesystem, not the reference graph:
a per-file ceiling, a non-exempt total for first-paint weight, and `MAX_SHIPPED_BYTES` covering
everything *including* exemptions — because exempt previously meant unbounded.

The preview in the create-a-trip form is a **`data:` URL, not an object URL**: `img-src` allows
`'self'`, `data:` and the two Supabase origins, but **not `blob:`** (only `media-src` carries that,
for the video poster). `ng serve` sends no CSP, so an object URL previews perfectly here and is
blocked in production.
