import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { FULL_IMAGE, downscaleImage } from '../experiences/shared/image-downscale';

/** The fields a scanned receipt pre-fills — each independently nullable. */
export interface ReceiptDraft {
  description: string | null;
  amountCents: number | null;
  date: string | null;
}

/**
 * Read a receipt photo into a draft expense (AI receipt scanning).
 *
 * FAILS OPEN, everywhere: a browser that can't decode the image, a rate limit,
 * an unconfigured or erroring AI — all return null, and the caller simply keeps
 * the manual form it already had. The result is only ever a SUGGESTION the user
 * reviews and edits; nothing here saves anything.
 *
 * The image is downscaled with the same spec photos use (FULL_IMAGE) before it
 * leaves the device — a smaller upload that the receipt-scan function still
 * reads at `detail: 'high'` (small receipt text needs the tiles; low detail
 * downscales to 512px and misreads). The OpenAI call happens server-side in the
 * edge function, so the provider's origin never touches the client or its CSP.
 */
@Injectable({ providedIn: 'root' })
export class ReceiptScanService {
  private readonly supabase = inject(SupabaseService);

  async scan(file: Blob): Promise<ReceiptDraft | null> {
    const downscaled = await downscaleImage(file, FULL_IMAGE);
    if (downscaled.kind !== 'encoded') {
      return null;
    }
    const image = await blobToDataUrl(downscaled.blob).catch(() => null);
    if (!image) {
      return null;
    }

    // A non-2xx (rate-limited, not_configured, ai_error) surfaces as `error`
    // with `data` null — all of which mean "couldn't read it, enter manually".
    const { data, error } = await this.supabase.client.functions.invoke<ReceiptDraft>('receipt-scan', {
      body: { image },
    });
    if (error || !data) {
      return null;
    }
    return {
      description: typeof data.description === 'string' ? data.description : null,
      amountCents: typeof data.amountCents === 'number' ? data.amountCents : null,
      date: typeof data.date === 'string' ? data.date : null,
    };
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
