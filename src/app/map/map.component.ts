import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewEncapsulation,
  computed,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import * as L from 'leaflet';
import { ExperienceCoverComponent } from '../dashboard/experience-cover.component';
import { tooltipLabel } from './tooltip-label';
import { Router, RouterLink } from '@angular/router';
import { Experience, isCompleted } from '../dashboard/experience';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';
import { GeocodingService } from './geocoding.service';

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
  // selectors and break the plugin's own markup, hence None.
  styleUrls: ['../../../node_modules/leaflet/dist/leaflet.css'],
  encapsulation: ViewEncapsulation.None,
  imports: [RouterLink, ExperienceLoadStateComponent, ExperienceCoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MapComponent implements OnDestroy {
  private readonly experienceService = inject(ExperienceService);
  private readonly geocodingService = inject(GeocodingService);
  private readonly router = inject(Router);

  private readonly mapContainer = viewChild<ElementRef<HTMLDivElement>>('mapContainer');

  protected readonly completed = computed(() => this.experienceService.experiences().filter(isCompleted));

  private map: L.Map | null = null;
  private readonly markers = new Map<string, L.Marker>();
  private initialized = false;

  /**
   * Set by ngOnDestroy so the geocoding loop stops (F-157).
   *
   * populateMarkers walks every experience without coordinates, one per 1.1s
   * to respect Nominatim's rate limit — so it routinely outlives the screen
   * that started it. Without this it kept geocoding, kept writing coordinates,
   * and kept calling addMarker against a map that had already been removed,
   * for as long as the list was.
   */
  private destroyed = false;

  /** Lets ngOnDestroy cut the in-flight rate-limit wait short. */
  private pendingDelay: { timer: ReturnType<typeof setTimeout>; resolve: () => void } | null = null;

  constructor() {
    // ExperienceService loads its data asynchronously, so `completed()` is
    // still empty on the very first render — a one-time ngAfterViewInit
    // pass would run before that data (and the #mapContainer div, which is
    // only in the DOM once completed().length > 0) actually exist. This
    // effect re-runs whenever either completed() or the view-child element
    // changes, so it naturally waits for both to be ready instead of racing
    // the async load.
    effect(() => {
      if (this.initialized) {
        return;
      }

      const experiences = this.completed();
      if (experiences.length === 0) {
        return;
      }

      const el = this.mapContainer()?.nativeElement;
      if (!el) {
        return;
      }

      this.initialized = true;
      this.initializeMap(el, experiences);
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

  private initializeMap(el: HTMLDivElement, experiences: Experience[]): void {
    this.map = L.map(el).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 18,
    }).addTo(this.map);

    void this.populateMarkers(experiences);
  }

  private async populateMarkers(experiences: Experience[]): Promise<void> {
    const withCoords = experiences.filter((e) => e.latitude != null && e.longitude != null);
    const withoutCoords = experiences.filter((e) => e.latitude == null || e.longitude == null);

    for (const experience of withCoords) {
      this.addMarker(experience);
    }
    this.fitToMarkers();

    // Checked before every await and after every one: each iteration spans at
    // least one network call plus a 1.1s wait, so the component can be
    // destroyed at any of them (F-157).
    for (const experience of withoutCoords) {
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

      this.experienceService.updateExperienceCoordinates(experience.id, result.lat, result.lng);
      this.addMarker({ ...experience, latitude: result.lat, longitude: result.lng });
      this.fitToMarkers();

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

    // A node, never a string — see tooltipLabel (F-188). Passing
    // `experience.name` directly reached Leaflet's `innerHTML` assignment.
    const marker = L.marker([experience.latitude, experience.longitude])
      .addTo(this.map)
      .bindTooltip(tooltipLabel(experience.name));
    marker.on('click', () => this.router.navigate(['/experiences', experience.id]));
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
