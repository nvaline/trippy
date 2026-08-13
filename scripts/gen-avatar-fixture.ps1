# Regenerates src/testing/avatar-fixture.ts (F-269).
#
# The avatar specs used to encode their fixture JPEG at runtime with
# OffscreenCanvas.convertToBlob -- the same fragile half (ENCODING) that made
# both video specs flake before their fixtures became committed bytes. This
# renders the identical picture once -- a diagonal gradient with high-frequency
# 3px squares, so the JPEG encoder cannot cheat the size down -- and writes it
# into the TypeScript fixture as base64.
#
# Deterministic by construction (no randomness, fixed geometry), so re-running
# this should only change the bytes if the .NET JPEG encoder itself changes.
# Run from the repo root:  powershell -File scripts/gen-avatar-fixture.ps1

Add-Type -AssemblyName System.Drawing

$width = 1600
$height = 1200

$bitmap = New-Object System.Drawing.Bitmap($width, $height)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)

$rect = New-Object System.Drawing.Rectangle(0, 0, $width, $height)
$from = [System.Drawing.Color]::FromArgb(0xF0, 0xA0, 0x20)
$to = [System.Drawing.Color]::FromArgb(0x20, 0x40, 0x80)
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $from, $to, [System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal)
$graphics.FillRectangle($brush, $rect)

# High-frequency detail, same recipe the spec's OffscreenCanvas version drew:
# alternating light/dark 3px squares scattered on a fixed lattice.
$light = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(0xFF, 0xFF, 0xFF))
$dark = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(0x10, 0x10, 0x10))
for ($i = 0; $i -lt 6000; $i++) {
  $brushToUse = if ($i % 2) { $light } else { $dark }
  $graphics.FillRectangle($brushToUse, ($i * 37) % $width, ($i * 53) % $height, 3, 3)
}

$graphics.Dispose()

$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$encoderParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$encoderParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]90)

$stream = New-Object System.IO.MemoryStream
$bitmap.Save($stream, $jpegCodec, $encoderParams)
$bitmap.Dispose()
$bytes = $stream.ToArray()
$stream.Dispose()

$base64 = [Convert]::ToBase64String($bytes)
# An ARRAY joined at runtime, not a `+` concatenation chain: thousands of
# chained binary expressions overflow ESLint's parser stack ("Maximum call
# stack size exceeded"), where an array literal is flat. 100-char lines.
$lines = for ($i = 0; $i -lt $base64.Length; $i += 100) {
  $chunk = $base64.Substring($i, [Math]::Min(100, $base64.Length - $i))
  "  '$chunk',"
}

$header = @"
/**
 * A real, decodable JPEG -- committed as bytes rather than encoded at test time.
 *
 * ## Why this is a constant and not an OffscreenCanvas call (F-269)
 *
 * The avatar specs used to draw and ENCODE their fixture photo at runtime, the
 * same fragile half that made both video specs flake before
 * ``video-fixture.ts`` existed: encoding depends on the machine and the moment,
 * decoding does not -- baseline JPEG has a software decode path in every Chrome
 * on every platform. The one observed avatar flake (2026-08-11) was never
 * attributed to a mechanism; what this removes is the entire class the fixture
 * contributed, so any recurrence can only implicate the product path the spec
 * exists to test.
 *
 * It is still a genuine photo-shaped image, and ``downscaleImage`` really
 * decodes and re-encodes it -- that is the feature under test and is untouched.
 * The picture is the same one the runtime version drew: a diagonal gradient
 * with high-frequency 3px squares, so the encoder cannot cheat the size down
 * and make the size assertions meaningless.
 *
 * Regenerate with ``scripts/gen-avatar-fixture.ps1`` (deterministic geometry;
 * the bytes only change if the .NET JPEG encoder does).
 */

/** $width x $height, $($bytes.Length) bytes, JPEG quality 90. */
const AVATAR_JPEG_CHUNKS: string[] = [
"@

$footer = @"
];

export const AVATAR_FIXTURE = { width: $width, height: $height, bytes: $($bytes.Length) };

/** The committed JPEG as a File, the shape ``uploadAvatar`` takes. */
export function avatarPhotoFile(name = 'avatar.jpg'): File {
  const raw = atob(AVATAR_JPEG_CHUNKS.join(''));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return new File([bytes], name, { type: 'image/jpeg' });
}
"@

$out = $header + "`n" + ($lines -join "`n") + "`n" + $footer
[System.IO.File]::WriteAllText("src\testing\avatar-fixture.ts", $out.Replace("`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "wrote src/testing/avatar-fixture.ts ($($bytes.Length) bytes of JPEG, $width x $height)"


