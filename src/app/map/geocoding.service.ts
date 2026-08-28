import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { DemoService } from '../core/demo.service';

export interface Coordinates {
  lat: number;
  lng: number;
}

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

@Injectable({ providedIn: 'root' })
export class GeocodingService {
  private readonly supabase = inject(SupabaseService);
  private readonly demo = inject(DemoService);

  // Nominatim asks callers to identify themselves via User-Agent (which
  // browsers won't let fetch() set) or Referer — the browser's default
  // referrer policy already sends our origin on this cross-origin request,
  // which is enough at this app's tiny personal-scale request volume. If
  // index.html ever gets a stricter <meta name="referrer"> / Referrer-Policy
  // for unrelated reasons, that identification silently goes away — this
  // comment is the tripwire for future-you.
  async geocode(location: string): Promise<Coordinates | null> {
    const query = location.trim();
    if (!query) {
      return null;
    }

    try {
      const url = `${NOMINATIM_URL}?q=${encodeURIComponent(query)}&format=jsonv2&limit=1`;
      const response = await fetch(url);
      if (!response.ok) {
        return null;
      }

      const results = (await response.json()) as { lat: string; lon: string }[];
      const [result] = results;
      if (!result) {
        return null;
      }

      return { lat: Number(result.lat), lng: Number(result.lon) };
    } catch {
      return null;
    }
  }

  async persistCoordinates(experienceId: string, lat: number, lng: number): Promise<void> {
    // Demo mode: opening /map geocodes every trip without coordinates and
    // persists each one — a write loop nobody asked for. The seeded trips all
    // carry coordinates, so this is belt-and-braces; skip silently, never
    // refuse — it is background work, not something the visitor did.
    if (this.demo.isDemo()) {
      return;
    }
    const { error } = await this.supabase.client.rpc('set_experience_coordinates', {
      p_experience_id: experienceId,
      p_latitude: lat,
      p_longitude: lng,
    });

    if (error) {
      throw error;
    }
  }
}
