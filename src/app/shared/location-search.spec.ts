import { TestBed } from '@angular/core/testing';
import { LocationSearchService } from './location-search.service';

/**
 * The Photon response mapping — the part of the autocomplete that would break
 * silently if komoot's GeoJSON shape drifted or a mapping edit slipped.
 *
 * The coordinate order spec is the load-bearing one: GeoJSON is [lon, lat],
 * the app's Coordinates is {lat, lng}, and swapping them produces pins in the
 * ocean with every other check green.
 */
describe('LocationSearchService', () => {
  let service: LocationSearchService;
  let fetchSpy: jasmine.Spy;

  function photonResponse(features: unknown[]): Response {
    return new Response(JSON.stringify({ features }), { status: 200 });
  }

  function feature(props: Record<string, string>, lon: number, lat: number): unknown {
    return { geometry: { coordinates: [lon, lat] }, properties: props };
  }

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(LocationSearchService);
    fetchSpy = spyOn(window, 'fetch');
  });

  it('maps GeoJSON [lon, lat] into {lat, lng} the right way round', async () => {
    fetchSpy.and.resolveTo(photonResponse([feature({ name: 'Kyoto', country: 'Japan' }, 135.77, 35.01)]));

    const [result] = await service.search('Kyoto');

    expect(result.lat).toBe(35.01);
    expect(result.lng).toBe(135.77);
  });

  it('composes a label without repeating a part, and drops duplicate places', async () => {
    fetchSpy.and.resolveTo(
      photonResponse([
        // Photon returns a city's own name as its city too — "Kyoto, Kyoto"
        // helps no one.
        feature({ name: 'Kyoto', city: 'Kyoto', country: 'Japan' }, 135.77, 35.01),
        feature({ name: 'Kyoto', city: 'Kyoto', country: 'Japan' }, 135.77, 35.01),
        feature({ name: 'Kyoto Station', city: 'Kyoto', country: 'Japan' }, 135.75, 34.98),
      ]),
    );

    const results = await service.search('Kyoto');

    expect(results.map((r) => r.label)).toEqual(['Kyoto, Japan', 'Kyoto Station, Kyoto, Japan']);
  });

  it('caps a label at the location column limit', async () => {
    fetchSpy.and.resolveTo(photonResponse([feature({ name: 'x'.repeat(300), country: 'Japan' }, 135, 35)]));

    const [result] = await service.search('x');

    // experiences_location_length is 200; a picked label must never be the
    // thing that trips it.
    expect(result.label.length).toBeLessThanOrEqual(200);
  });

  it('answers [] for a non-OK response, a thrown fetch, and an empty query', async () => {
    fetchSpy.and.resolveTo(new Response('slow down', { status: 429 }));
    expect(await service.search('Kyoto')).toEqual([]);

    fetchSpy.and.rejectWith(new TypeError('offline'));
    expect(await service.search('Kyoto')).toEqual([]);

    fetchSpy.calls.reset();
    expect(await service.search('   ')).toEqual([]);
    expect(fetchSpy).withContext('whitespace never spends a request').not.toHaveBeenCalled();
  });

  it('skips features missing coordinates or any usable name', async () => {
    fetchSpy.and.resolveTo(
      photonResponse([
        { properties: { name: 'No geometry' } },
        { geometry: { coordinates: [135, 35] }, properties: {} },
        feature({ name: 'Kept', country: 'Japan' }, 135, 35),
      ]),
    );

    const results = await service.search('anything');

    expect(results.map((r) => r.label)).toEqual(['Kept, Japan']);
  });
});
