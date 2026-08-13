import { Injectable } from '@angular/core';

/** One place a typed query resolved to: a label to show, coordinates to keep. */
export interface LocationSuggestion {
  label: string;
  lat: number;
  lng: number;
}

/**
 * Photon (komoot's open-source OSM geocoder), NOT Nominatim, and the choice is
 * a policy fact rather than a preference: Nominatim's usage policy forbids
 * autocomplete outright — "you must not implement such a service on the client
 * side using the API" — while Photon is built for search-as-you-type, keyless,
 * and free within reasonable limits. Nominatim stays for what it already does
 * (the map's one-shot geocode of free-typed locations); this endpoint exists
 * only for the suggestion dropdown.
 *
 * Availability is explicitly best-effort ("availability not guaranteed"), so
 * every failure path returns [] and the caller renders nothing: the location
 * field must remain the plain text input it always was whenever this service
 * has a bad day — the HIBP fail-open rule, applied to a nicety instead of a
 * safeguard. If komoot ever throttles us for real, Photon is open source with
 * the same API shape, so the escape hatch is a self-hosted URL here, not a
 * rewrite.
 *
 * Identification is the browser's default Referer, exactly like
 * GeocodingService — and the same tripwire applies: a stricter Referrer-Policy
 * added for unrelated reasons would silently anonymise these requests.
 */
const PHOTON_URL = 'https://photon.komoot.io/api';

/** What Photon returns: GeoJSON features with [lon, lat] geometry. */
interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

/**
 * The experiences.location column caps at 200 characters
 * (experiences_location_length); a picked label must never be the thing that
 * trips it.
 */
const MAX_LABEL_LENGTH = 200;

@Injectable({ providedIn: 'root' })
export class LocationSearchService {
  /**
   * Top matches for a partial query. The AbortSignal is the caller's half of
   * the contract: a new keystroke aborts the previous request rather than
   * letting stale answers race fresh ones.
   */
  async search(query: string, signal?: AbortSignal): Promise<LocationSuggestion[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    try {
      const url = `${PHOTON_URL}?q=${encodeURIComponent(trimmed)}&limit=5&lang=en`;
      const response = await fetch(url, { signal });
      if (!response.ok) {
        return [];
      }

      const body = (await response.json()) as { features?: PhotonFeature[] };
      const seen = new Set<string>();
      const suggestions: LocationSuggestion[] = [];

      for (const feature of body.features ?? []) {
        const suggestion = toSuggestion(feature);
        // Photon happily returns the same town from two OSM objects; a
        // dropdown with visible duplicates reads as broken.
        if (suggestion && !seen.has(suggestion.label)) {
          seen.add(suggestion.label);
          suggestions.push(suggestion);
        }
      }

      return suggestions;
    } catch {
      // Aborted, offline, or Photon down — all the same to the caller:
      // nothing to suggest.
      return [];
    }
  }
}

function toSuggestion(feature: PhotonFeature): LocationSuggestion | null {
  const [lng, lat] = feature.geometry?.coordinates ?? [];
  const props = feature.properties ?? {};
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }

  // "Name, city, state, country", each part once: Photon repeats the name as
  // the city for a city result, and a label reading "Kyoto, Kyoto" helps no one.
  const parts: string[] = [];
  const name = props.name ?? [props.street, props.housenumber].filter(Boolean).join(' ');
  for (const part of [name, props.city, props.state, props.country]) {
    if (part && !parts.includes(part)) {
      parts.push(part);
    }
  }

  if (parts.length === 0) {
    return null;
  }

  return { label: parts.join(', ').slice(0, MAX_LABEL_LENGTH), lat, lng };
}
