-- Video on the timeline (F-140), and the last place a HEIC could land (F-147).
--
-- MVP item 2 has always read "Photo/video upload", `media.media_type` has
-- allowed 'video' since the table was designed, and `welcome.component.ts`
-- advertises a video timeline to every visitor. The bucket refused video/mp4
-- the entire time. Three layers disagreeing, with the most public one
-- overclaiming.
--
-- Nothing here touches a table: the schema was already right. The bucket is a
-- ROW in storage.buckets, which is why no policy check, no grant check and no
-- `db:check-live` run could see the contradiction — that scope gap is the
-- reason audit/probes/suites/media-video.mjs exists.

update storage.buckets
set
  -- video/quicktime as well as video/mp4, because Safari reports every iPhone
  -- recording as quicktime regardless of the codec inside it; accepting only
  -- mp4 would refuse the primary upload path on the primary device.
  --
  -- image/heic comes OUT. Since F-164 the client re-encodes anything it can
  -- decode and refuses anything it cannot, so a HEIC can no longer arrive by
  -- the normal path — except through downscaleImage's `failed` fallback, which
  -- uploads the original untouched. That was the last route to a stored file
  -- most browsers render as a broken image, and it closes here, at the server,
  -- which is where F-147's row always said the contradiction lived.
  allowed_mime_types = array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime'
  ],
  -- 15 MB -> 25 MB: about 22 seconds of iPhone 1080p at ~1.1 MB/s.
  --
  -- The number is a storage decision, not a comfort one. Free tier is 1 GB, a
  -- downscaled photo costs ~194 kB (F-164), so 25 MB x 40 videos IS the whole
  -- tier. Egress bites first: 5 GB/month is one 25 MB video watched 200 times.
  -- Recorded here because a future round will want the arithmetic, not the
  -- verdict.
  --
  -- Note this limit is per BUCKET, not per MIME type, so images nominally gain
  -- the same headroom. In practice they are re-encoded to ~175 kB before
  -- upload, so the widening only reaches a client that bypasses the app — and
  -- the client keeps its own separate 15 MB image cap for that reason.
  file_size_limit = 26214400
where id = 'media';
