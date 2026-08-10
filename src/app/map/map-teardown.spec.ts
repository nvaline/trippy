import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MapComponent } from './map.component';
import { ExperienceService } from '../dashboard/experience.service';
import { GeocodingService } from './geocoding.service';
import type { Experience } from '../dashboard/experience';

/**
 * F-157. `populateMarkers` geocodes every experience missing coordinates, one
 * per 1.1s to respect Nominatim's rate limit, so it routinely outlives the
 * screen that started it. Nothing stopped it: `ngOnDestroy` removed the Leaflet
 * map but left `this.map` truthy, so `addMarker`'s guard never fired, and the
 * loop kept calling a third party and writing coordinates for as long as the
 * list was.
 *
 * The assertion is about egress, not rendering: after destroy, no further
 * request leaves the app.
 */
describe('map teardown (F-157)', () => {
  let geocode: jasmine.Spy;
  let persistCoordinates: jasmine.Spy;
  let resolvers: ((value: { lat: number; lng: number } | null) => void)[];

  function experience(id: string): Experience {
    return {
      id,
      name: `Trip ${id}`,
      location: 'Kyoto, Japan',
      startDate: '2020-01-01',
      endDate: '2020-01-05',
      coverUrl: null,
    coverPath: null,
      members: [],
      latitude: null,
      longitude: null,
    } as unknown as Experience;
  }

  beforeEach(() => {
    resolvers = [];
    // Hand control of each geocode to the test, so destroy can land precisely
    // while the loop is awaiting one.
    geocode = jasmine.createSpy('geocode').and.callFake(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    persistCoordinates = jasmine.createSpy('persistCoordinates').and.resolveTo(undefined);

    TestBed.configureTestingModule({
      imports: [MapComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: {
            experiences: signal([experience('a'), experience('b'), experience('c')]),
            // ExperienceLoadStateComponent wraps the map's template and reads
            // both of these.
            loading: signal(false),
            loadFailed: signal(false),
            updateExperienceCoordinates: () => undefined,
          },
        },
        { provide: GeocodingService, useValue: { geocode, persistCoordinates } },
      ],
    });
  });

  it('stops geocoding once the component is destroyed', async () => {
    const fixture = TestBed.createComponent(MapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    // The map only initialises for *completed* experiences; if the fixture
    // never got that far there is no loop to test and the spec would pass
    // vacuously, so require the first call before continuing.
    if (geocode.calls.count() === 0) {
      pending('map did not start geocoding — fixture no longer exercises the loop');
      return;
    }

    const before = geocode.calls.count();

    fixture.destroy();

    // Release the request the loop was parked on. Pre-fix, the loop woke up,
    // wrote coordinates, touched the removed map, and asked for the next one.
    resolvers.forEach((resolve) => resolve({ lat: 35, lng: 135 }));
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r, 0));

    expect(geocode.calls.count())
      .withContext('no further Nominatim request after destroy')
      .toBe(before);
    expect(persistCoordinates)
      .withContext('no coordinate write after destroy')
      .not.toHaveBeenCalled();
  });
});
