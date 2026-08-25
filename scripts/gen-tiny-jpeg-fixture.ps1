# Regenerates src/testing/tiny-jpeg.ts (F-269).
#
# Three specs needed nothing more than "a real, decodable JPEG" and each drew
# and ENCODED one at runtime with OffscreenCanvas.convertToBlob / canvas.toBlob.
# Encoding is the fragile half -- the class that made both video specs flake and
# that the avatar fixture was created to remove. These specs do not care what
# the picture is, only that a browser can decode it, so the cheapest correct
# answer is committed bytes.
#
# Deliberately tiny (32x32): unlike the avatar fixture, nothing here asserts on
# dimensions or compressibility, so there is no reason to pay for a large decode
# in specs that only need a valid image to hand to a mocked upload.
#
# Deterministic by construction. Run from the repo root:
#   powershell -File scripts/gen-tiny-jpeg-fixture.ps1

Add-Type -AssemblyName System.Drawing

$size = 32

$bitmap = New-Object System.Drawing.Bitmap($size, $size)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)

# A flat fill would encode to almost nothing and decode to something a
# too-clever future optimisation might treat as empty. A two-tone checker keeps
# it unmistakably an image while staying trivially small.
$rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
$graphics.FillRectangle([System.Drawing.Brushes]::SteelBlue, $rect)
$dark = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(0x20, 0x20, 0x20))
for ($y = 0; $y -lt $size; $y += 8) {
  for ($x = 0; $x -lt $size; $x += 8) {
    if ((($x / 8) + ($y / 8)) % 2 -eq 0) {
      $graphics.FillRectangle($dark, $x, $y, 8, 8)
    }
  }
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
# An ARRAY joined at runtime, not a `+` chain: thousands of chained binary
# expressions overflow ESLint's parser stack, where an array literal is flat.
$lines = for ($i = 0; $i -lt $base64.Length; $i += 100) {
  $chunk = $base64.Substring($i, [Math]::Min(100, $base64.Length - $i))
  "  '$chunk',"
}

$header = @"
/**
 * A real, decodable 32x32 JPEG -- committed as bytes, never encoded at runtime.
 *
 * ## Why (F-269)
 *
 * Three specs needed only "an image a browser can decode" and each drew and
 * ENCODED one per run. Encoding is the fragile half: it is what made both video
 * specs flake, on two different machines, and it is the class
 * ``avatar-fixture.ts`` was created to remove from the avatar specs. Decoding is
 * not fragile -- baseline JPEG has a software path in every Chrome on every
 * platform.
 *
 * Use this wherever a spec needs a valid image and does not care what it shows.
 * If a spec asserts on DIMENSIONS or on how well the bytes compress, it wants
 * ``avatar-fixture.ts`` instead; if it is testing the encoder itself, it wants a
 * real encode and ``scripts/spec-media-encoding.test.mjs`` records the exemption.
 *
 * Regenerate with ``scripts/gen-tiny-jpeg-fixture.ps1``.
 */

const TINY_JPEG_CHUNKS = [
"@

$footer = @"
];

export const TINY_JPEG = { width: $size, height: $size, bytes: $($bytes.Length) };

/** The committed JPEG as a File. */
export function tinyJpegFile(name = 'tiny.jpg'): File {
  const raw = atob(TINY_JPEG_CHUNKS.join(''));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return new File([bytes], name, { type: 'image/jpeg' });
}
"@

# BOM-less UTF-8 with LF, matching gen-avatar-fixture.ps1. PowerShell 5.1s
# -Encoding utf8 writes a BOM, which the sibling fixtures do not carry and
# which nothing else in src/ has.
$out = $header + "`n" + ($lines -join "`n") + "`n" + $footer
[System.IO.File]::WriteAllText("src\testing\tiny-jpeg.ts", $out.Replace("`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))

Write-Host "src/testing/tiny-jpeg.ts written -- $($bytes.Length) bytes, ${size}x${size}"
