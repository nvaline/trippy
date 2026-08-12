import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewEncapsulation,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import * as L from 'leaflet';
import { FormsModule } from '@angular/forms';
import { ExperienceCoverComponent } from '../dashboard/experience-cover.component';
import { tooltipLabel } from './tooltip-label';
import { Router, RouterLink } from '@angular/router';
import { Experience } from '../dashboard/experience';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';
import { GeocodingService } from './geocoding.service';
import { MAP_DATE_FILTERS, MapDateFilter, filterForMap, mapFilterCounts } from './map-filter';
import { pinPopup, trippyPinIcon } from './trippy-pin';

const NOMINATIM_DELAY_MS = 1100;
const DEFAULT_CENTER: L.LatLngTuple = [39.8, -98.6];
const DEFAULT_ZOOM = 4;
const SINGLE_PIN_ZOOM = 10;

@Component({
  selector: 'app-map',
  templateUrl: './map.component.html',
  // Leaflet's stylesheet is scoped to this component rather than listed in
  // angular.json's global styles, so it isn't render-blocking on every other
  // route. Angular's default emulated encapsulation would rewrite these
  // selectors and break the plugin's own markup, hence None — which also
  // means map.component.css is global once loaded; everything in it is
  // namespaced accordingly.
  styleUrls: ['../../../node_modules/leaflet/dist/leaflet.css', './map.component.css'],
  encapsulation: ViewEncapsulation.None,
  imports: [RouterLink, FormsModule, ExperienceLoadStateComponent, ExperienceCoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MapComponent implements OnDestroy {
  private readonly experienceService = inject(ExperienceService);
  private readonly geocodingService = inject(GeocodingService);
  private readonly router = inject(Router);

  private readonly mapContainer = viewChild<ElementRef<HTMLDivElement>>('mapContainer');

  protected readonly dateFilters = MAP_DATE_FILTERS;
  protected readonly dateFilter = signal<MapDateFilter>('all');
  protected query = '';
  /** Mirrors `query` as a signal so the marker reconcile effect tracks it. */
  protected readonly querySignal = signal('');

  protected readonly all = computed(() => this.experienceService.experiences());
  protected readonly filtered = computed(() => filterForMap(this.all(), this.dateFilter(), this.querySignal()));
  protected readonly counts = computed(() => mapFilterCounts(this.all()));

  private map: L.Map | null = null;
  /**
   * Mirrors `map` for the reconcile effect. Effects wake only on SIGNAL
   * reads, and `map` is a plain field — without this, the reconcile effect
   * runs once before the map exists, returns, and never runs again: zero
   * pins, forever, found by the page spec before it could ship.
   */
  private readonly mapReady = signal(false);
  private readonly markers = new Map<string, L.Marker>();
  private initialized = false;

  /**
   * True once the person has panned or zoomed themselves. Until then the map
   * may re-fit as geocoding results land; afterwards it must not — a view the
   * user chose being yanked away by a background loop is the single most
   * jarring thing the old map did, once per geocoded trip, 1.1s apart. A
   * filter change is an explicit act and always re-fits.
   */
  private userInteracted = false;

  /** Detects filter-driven reconciles, which re-fit even after interaction. */
  private lastFilterKey = 'all|';

  /** Set by ngOnDestroy so the geocoding loop stops (F-157). */
  private destroyed = false;

  /** Lets ngOnDestroy cut the in-flight rate-limit wait short. */
  private pendingDelay: { timer: ReturnType<typeof setTimeout>; resolve: () => void } | null = null;

  constructor() {
    // ExperienceService loads asynchronously, so the list is empty on the
    // very first render and #mapContainer (rendered only once any trips
    // exist) with it. This effect re-runs as either changes and initializes
    // exactly once, when both are ready.
    effect(() => {
      if (this.initialized) {
        return;
      }
      if (this.all().length === 0) {
        return;
      }
      const el = this.mapContainer()?.nativeElement;
      if (!el) {
        return;
      }

      this.initialized = true;
      this.initializeMap(el);
      void this.geocodeMissing();
    });

    // Markers RECONCILE with the filtered list rather than being added once:
    // a chip press must remove pins, a search must narrow them, and a
    // geocoding result must surface one — all through the same path, so the
    // pins can never disagree with the cards below them.
    effect(() => {
      const visible = this.filtered();
      const filterKey = `${this.dateFilter()}|${this.querySignal()}`;
      if (!this.mapReady() || !this.map) {
        return;
      }

      const wanted = new Map(
        visible.filter((e) => e.latitude != null && e.longitude != null).map((e) => [e.id, e] as const),
      );

      let changed = false;
      for (const [id, marker] of this.markers) {
        if (!wanted.has(id)) {
          marker.remove();
          this.markers.delete(id);
          changed = true;
        }
      }
      for (const experience of wanted.values()) {
        if (!this.markers.has(experience.id)) {
          this.addMarker(experience);
          changed = true;
        }
      }

      const filterChanged = filterKey !== this.lastFilterKey;
      this.lastFilterKey = filterKey;
      if (changed && (filterChanged || !this.userInteracted)) {
        this.fitToMarkers();
      }
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;

    // Resolve rather than abandon: the loop is parked on this promise, and a
    // never-settling one would leave it suspended forever instead of waking
    // it to see `destroyed` and return.
    if (this.pendingDelay) {
      clearTimeout(this.pendingDelay.timer);
      this.pendingDelay.resolve();
      this.pendingDelay = null;
    }

    this.map?.remove();
    // Nulled, not just removed. addMarker guards on `!this.map`, and a removed
    // Leaflet map is still a truthy object — so the guard only started working
    // once this line existed.
    this.map = null;
    this.markers.clear();
  }

  protected onQueryChange(value: string): void {
    this.query = value;
    this.querySignal.set(value);
  }

  private initializeMap(el: HTMLDivElement): void {
    this.map = L.map(el).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 18,
    }).addTo(this.map);

    // User gestures only — Leaflet's own 'zoomstart'/'movestart' also fire for
    // programmatic fitBounds, which would mark the map as touched the moment
    // this code fit it.
    el.addEventListener('pointerdown', () => (this.userInteracted = true), { capture: true });
    el.addEventListener('wheel', () => (this.userInteracted = true), { capture: true, passive: true });

    this.mapReady.set(true);
  }

  /**
   * Geocodes EVERY trip missing coordinates, not just the visible ones — a
   * pin should already be there when a chip reveals its trip. One request per
   * 1.1s (Nominatim's rate limit, see ACCEPTED.md), checked against
   * `destroyed` before and after every await because the loop routinely
   * outlives the page (F-157).
   */
  private async geocodeMissing(): Promise<void> {
    const missing = this.all().filter((e) => e.latitude == null || e.longitude == null);

    for (const experience of missing) {
      if (this.destroyed) {
        return;
      }
      if (!experience.location.trim()) {
        continue;
      }

      const result = await this.geocodingService.geocode(experience.location);
      if (this.destroyed) {
        return;
      }
      if (!result) {
        await this.delay();
        continue;
      }

      try {
        await this.geocodingService.persistCoordinates(experience.id, result.lat, result.lng);
      } catch {
        await this.delay();
        continue;
      }
      if (this.destroyed) {
        return;
      }

      // No direct addMarker: updating the service's signal re-runs the
      // reconcile effect, which adds the pin only if the current filter shows
      // it. One write path for pins, whatever caused the change.
      this.experienceService.updateExperienceCoordinates(experience.id, result.lat, result.lng);

      await this.delay();
    }
  }

  private delay(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingDelay = null;
        resolve();
      }, NOMINATIM_DELAY_MS);
      this.pendingDelay = { timer, resolve };
    });
  }

  private addMarker(experience: Experience): void {
    if (!this.map || this.markers.has(experience.id) || experience.latitude == null || experience.longitude == null) {
      return;
    }

    // The brand pin, not L.Icon.Default — whose bundler-broken image URLs are
    // why every pin on this map was INVISIBLE (tooltips anchored to nothing).
    // Tooltip and popup content are nodes, never strings — see tooltipLabel
    // (F-188): a string here reaches Leaflet's innerHTML assignment.
    const marker = L.marker([experience.latitude, experience.longitude], { icon: trippyPinIcon() })
      .addTo(this.map)
      .bindTooltip(tooltipLabel(experience.name))
      .bindPopup(pinPopup(experience, () => this.router.navigate(['/experiences', experience.id])));
    this.markers.set(experience.id, marker);
  }

  private fitToMarkers(): void {
    if (!this.map) {
      return;
    }

    const markers = Array.from(this.markers.values());
    if (markers.length === 0) {
      return;
    }

    if (markers.length === 1) {
      this.map.setView(markers[0].getLatLng(), SINGLE_PIN_ZOOM);
      return;
    }

    this.map.fitBounds(L.latLngBounds(markers.map((m) => m.getLatLng())), { padding: [40, 40] });
  }
}
