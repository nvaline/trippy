# Regenerate the brand mark's shipped sizes from the 1024px master (F-263).
#
#   powershell -NoProfile -File scripts/brand-mark-sizes.ps1
#
# Why a PowerShell script rather than a node one: this repo has no image
# library — no sharp, no ImageMagick — and System.Drawing ships with Windows.
# It runs by hand when the mark changes, not in CI, so a Windows-only tool is
# an acceptable trade where a CI step would not be.
#
# The master lives in docs/brand/ and NOT in src/assets, because angular.json
# copies `src/assets/**/*` wholesale: a file there ships whether or not
# anything references it, which is exactly how 1.4 MB went unnoticed. The
# byte ceiling in scripts/asset-weight.test.mjs is what keeps it that way.
#
# 2x only. BrandMarkComponent renders at 40/56/128 CSS px and picks its file
# directly, so there is no srcset to satisfy; a 1x set would save the header
# ~4 kB and double the number of assets to keep in step.
#
# It also renders the three PWA icons (F-249), which are a different kind of
# asset and live in their own directory for that reason: nothing in the app
# ever draws them. The browser fetches them when someone installs trippy to a
# home screen, and the OS draws them afterwards — which is why they are exempt
# from the per-file byte ceiling that governs everything on the render path.

Add-Type -AssemblyName System.Drawing

$repo = Split-Path -Parent $PSScriptRoot
$master = Join-Path $repo "docs\brand\trippy_logo_icon-1024.png"
$imagesDir = Join-Path $repo "src\assets\images"
$pwaDir = Join-Path $imagesDir "pwa"

if (-not (Test-Path $master)) {
  Write-Error "master not found: $master"
  exit 1
}

$original = [System.Drawing.Image]::FromFile($master)
Write-Output ("master: {0}x{1}, {2:N0} bytes" -f $original.Width, $original.Height, (Get-Item $master).Length)

# One renderer for every size. $inset is the fraction of the canvas the mark
# occupies (1.0 = edge to edge); $background is $null for transparent.
function Write-Mark {
  param(
    [System.Drawing.Image] $Source,
    [int] $Size,
    [string] $Path,
    # Destination rectangle, as a fraction of the canvas. Default fills it.
    [double] $Scale = 1.0,
    [System.Nullable[System.Drawing.Color]] $Background = $null,
    # Source rectangle in pixels. Default is the whole image.
    [System.Nullable[System.Drawing.Rectangle]] $Crop = $null
  )

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

  if ($null -eq $Background) {
    $g.Clear([System.Drawing.Color]::Transparent)
  } else {
    $g.Clear($Background)
    # SourceCopy would stamp the mark's own transparent pixels over the ground
    # it was just filled with, leaving a transparent square where the padding
    # should be. Only an inset draw composites onto something.
    $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceOver
  }

  # TileFlipXY on the wrap mode: without it, GDI+ samples past the edge and
  # leaves a semi-transparent halo on an image with an alpha channel.
  $attr = New-Object System.Drawing.Imaging.ImageAttributes
  $attr.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)

  $src = if ($null -eq $Crop) {
    New-Object System.Drawing.Rectangle(0, 0, $Source.Width, $Source.Height)
  } else { $Crop }

  # Preserve the source aspect ratio: the crop is not square, so fitting it
  # into a square destination by ignoring that would stretch the mark.
  $longest = [Math]::Max($src.Width, $src.Height)
  $w = [int][Math]::Round($Size * $Scale * $src.Width / $longest)
  $h = [int][Math]::Round($Size * $Scale * $src.Height / $longest)
  $rect = New-Object System.Drawing.Rectangle(
    [int][Math]::Round(($Size - $w) / 2), [int][Math]::Round(($Size - $h) / 2), $w, $h)

  $g.DrawImage($Source, $rect, $src.X, $src.Y, $src.Width, $src.Height, [System.Drawing.GraphicsUnit]::Pixel, $attr)
  $g.Dispose()

  $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("  wrote {0}  {1:N0} bytes" -f (Split-Path -Leaf $Path), (Get-Item $Path).Length)
}

Write-Output "brand mark (rendered in-app):"
foreach ($size in @(80, 112, 256)) {
  Write-Mark -Source $original -Size $size -Path (Join-Path $imagesDir ("trippy_logo_icon-{0}.png" -f $size))
}

if (-not (Test-Path $pwaDir)) {
  New-Item -ItemType Directory -Path $pwaDir | Out-Null
}

Write-Output "PWA icons (fetched at install time, never on the render path):"

# The two sizes Chrome requires for installability. purpose "any", so
# transparency is correct — the browser and the launcher supply their own
# ground.
foreach ($size in @(192, 512)) {
  Write-Mark -Source $original -Size $size -Path (Join-Path $pwaDir ("icon-{0}.png" -f $size))
}

# Maskable is a different contract: the launcher crops it to whatever shape it
# likes, guaranteeing only a centred circle of 80% diameter. Two consequences,
# and the first is the one that is easy to get wrong.
#
# The master is NOT edge-to-edge art — measured, the pin occupies x 24-76%,
# y 13.5-79% of the canvas and sits high. Insetting the whole master to the
# safe zone therefore stacks margin on margin and produces a small mark parked
# above centre. So the art is located and cropped to first, then placed. The
# bounding box is measured on each run rather than hardcoded, so a new master
# cannot silently inherit the old one's framing.
#
# Second: the ground is OPAQUE. A transparent maskable icon renders as black on
# some Android launchers — the one failure mode worth spending canvas to avoid.
# White, because the art is a coloured pin drawn for a light ground; a brand
# tint behind it competes with its own gradient. One constant if that is wrong.
function Get-ArtBounds {
  param([System.Drawing.Image] $Source)

  # Scanned on a 128px proxy: GetPixel over a 1024x1024 image is seconds, and
  # ~1% precision on a bounding box is far below what the framing needs.
  $probe = 128
  $small = New-Object System.Drawing.Bitmap($probe, $probe, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $sg = [System.Drawing.Graphics]::FromImage($small)
  $sg.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $sg.DrawImage($Source, 0, 0, $probe, $probe)
  $sg.Dispose()

  $minX = $probe; $maxX = -1; $minY = $probe; $maxY = -1
  for ($y = 0; $y -lt $probe; $y++) {
    for ($x = 0; $x -lt $probe; $x++) {
      if ($small.GetPixel($x, $y).A -gt 16) {
        if ($x -lt $minX) { $minX = $x }
        if ($x -gt $maxX) { $maxX = $x }
        if ($y -lt $minY) { $minY = $y }
        if ($y -gt $maxY) { $maxY = $y }
      }
    }
  }
  $small.Dispose()

  if ($maxX -lt 0) { throw "the master appears to be fully transparent" }

  $k = $Source.Width / $probe
  New-Object System.Drawing.Rectangle(
    [int]($minX * $k), [int]($minY * $k),
    [int](($maxX - $minX + 1) * $k), [int](($maxY - $minY + 1) * $k))
}

$art = Get-ArtBounds -Source $original
Write-Output ("  art bounds in master: {0},{1} {2}x{3}" -f $art.X, $art.Y, $art.Width, $art.Height)

# Scaled so the art's DIAGONAL is 80% of the canvas, which is what actually
# guarantees the bounding box fits inside the safe circle — fitting its longest
# side instead would push the corners outside.
#
# Write-Mark draws the crop's longest side at Size*Scale, so the drawn diagonal
# is Size*Scale*(diagonal/longest); setting that to 0.8*Size gives:
$diagonal = [Math]::Sqrt($art.Width * $art.Width + $art.Height * $art.Height)
$safeScale = 0.8 * [Math]::Max($art.Width, $art.Height) / $diagonal

Write-Mark -Source $original -Size 512 -Path (Join-Path $pwaDir "icon-maskable-512.png") `
  -Scale $safeScale -Background ([System.Drawing.Color]::White) -Crop $art

$original.Dispose()

Write-Output "Re-encoding also drops the master's 24,853-byte C2PA (caBX) provenance chunk."
