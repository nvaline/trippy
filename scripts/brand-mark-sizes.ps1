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

Add-Type -AssemblyName System.Drawing

$repo = Split-Path -Parent $PSScriptRoot
$master = Join-Path $repo "docs\brand\trippy_logo_icon-1024.png"
$imagesDir = Join-Path $repo "src\assets\images"

if (-not (Test-Path $master)) {
  Write-Error "master not found: $master"
  exit 1
}

$original = [System.Drawing.Image]::FromFile($master)
Write-Output ("master: {0}x{1}, {2:N0} bytes" -f $original.Width, $original.Height, (Get-Item $master).Length)

foreach ($size in @(80, 112, 256)) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  # TileFlipXY on the wrap mode: without it, GDI+ samples past the edge and
  # leaves a semi-transparent halo on an image with an alpha channel.
  $attr = New-Object System.Drawing.Imaging.ImageAttributes
  $attr.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
  $rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
  $g.DrawImage($original, $rect, 0, 0, $original.Width, $original.Height, [System.Drawing.GraphicsUnit]::Pixel, $attr)
  $g.Dispose()

  $out = Join-Path $imagesDir ("trippy_logo_icon-{0}.png" -f $size)
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("  wrote trippy_logo_icon-{0}.png  {1:N0} bytes" -f $size, (Get-Item $out).Length)
}
$original.Dispose()

Write-Output "Re-encoding also drops the master's 24,853-byte C2PA (caBX) provenance chunk."
