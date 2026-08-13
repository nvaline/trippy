import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { LocationAutocompleteComponent } from './location-autocomplete.component';
import { LocationSearchService, LocationSuggestion } from './location-search.service';
import { Coordinates } from '../map/geocoding.service';

/**
 * The location autocomplete's contract (the feature, 2026-08-13).
 *
 * Two promises anchor everything here: free text always works exactly like the
 * plain input this replaced (Photon down, offline, or silent — all the same),
 * and coordinates are only ever reported while the text IS the picked text —
 * any keystroke afterwards withdraws them, because coordinates for edited text
 * are a stale cache (the rule update_experience already applies server-side).
 *
 * The debounce specs also guard the relationship with a FREE service: komoot's
 * Photon is keyless and best-effort, and a keystroke-per-request client is how
 * a free endpoint stops being available.
 */
describe('location autocomplete', () => {
  @Component({
    template: `
      <form [formGroup]="form" (ngSubmit)="submitted = submitted + 1">
        <app-location-autocomplete formControlName="location" (coordsChange)="coords.set($event)" />
        <button type="submit">Go</button>
      </form>
    `,
    imports: [ReactiveFormsModule, LocationAutocompleteComponent],
  })
  class Host {
    readonly form = new FormBuilder().nonNullable.group({ location: [''] });
    readonly coords = signal<Coordinates | null>(null);
    submitted = 0;
  }

  let fixture: ComponentFixture<Host>;
  let search: jasmine.Spy<(query: string, signal?: AbortSignal) => Promise<LocationSuggestion[]>>;

  const KYOTO: LocationSuggestion = { label: 'Kyoto, Japan', lat: 35.01, lng: 135.77 };
  const OSAKA: LocationSuggestion = { label: 'Osaka, Japan', lat: 34.69, lng: 135.5 };

  beforeEach(async () => {
    // Installed BEFORE the component exists so its setTimeout is the patched
    // one. Balanced by the afterEach below — a leaked clock is the
    // jasmine.clock() trap the common-passwords spec documents.
    jasmine.clock().install();

    search = jasmine.createSpy('search').and.resolveTo([KYOTO, OSAKA]);

    await TestBed.configureTestingModule({
      imports: [Host],
      providers: [{ provide: LocationSearchService, useValue: { search } }],
    }).compileComponents();

    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  function input(): HTMLInputElement {
    return fixture.nativeElement.querySelector('input');
  }

  function type(value: string): void {
    const element = input();
    element.value = value;
    element.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function key(name: string): void {
    input().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  /** Run the debounce out, then let the (stubbed) fetch's microtasks settle. */
  async function settleSearch(): Promise<void> {
    jasmine.clock().tick(301);
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function options(): HTMLButtonElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('[role="option"] button'));
  }

  it('spends no request on a query under three characters', async () => {
    type('Ky');
    await settleSearch();

    expect(search).not.toHaveBeenCalled();
    expect(fixture.componentInstance.form.getRawValue().location).toBe('Ky');
  });

  it('collapses a burst of keystrokes into one request for the final text', async () => {
    type('Kyo');
    jasmine.clock().tick(100);
    type('Kyot');
    jasmine.clock().tick(100);
    type('Kyoto');
    await settleSearch();

    expect(search).toHaveBeenCalledTimes(1);
    expect(search.calls.mostRecent().args[0]).toBe('Kyoto');
  });

  it('picking a suggestion fills the field and reports its coordinates', async () => {
    type('Kyoto');
    await settleSearch();
    expect(options().length).toBe(2);

    options()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    expect(fixture.componentInstance.form.getRawValue().location).toBe('Kyoto, Japan');
    expect(fixture.componentInstance.coords()).toEqual({ lat: 35.01, lng: 135.77 });
    expect(options().length).withContext('the list closes on pick').toBe(0);
  });

  it('typing after a pick withdraws the coordinates', async () => {
    type('Kyoto');
    await settleSearch();
    options()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.coords()).not.toBeNull();

    type('Kyoto, Japan but somewhere else');

    // The whole point: coordinates for text the user has edited are a stale
    // cache, and the parent must never submit them.
    expect(fixture.componentInstance.coords()).toBeNull();
  });

  it('Enter picks the highlighted suggestion instead of submitting the form', async () => {
    type('Kyoto');
    await settleSearch();

    key('ArrowDown');
    key('Enter');

    expect(fixture.componentInstance.form.getRawValue().location).toBe('Kyoto, Japan');
    expect(fixture.componentInstance.submitted).withContext('Enter was consumed by the pick').toBe(0);
  });

  it('Enter with no highlight keeps meaning "submit the form"', async () => {
    type('Kyoto');
    await settleSearch();

    // No ArrowDown: nothing highlighted, so the component must not steal the
    // key from the form it lives in.
    input().form!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(fixture.componentInstance.submitted).toBe(1);
  });

  it('Escape closes the list without reaching the surrounding dialog', async () => {
    type('Kyoto');
    await settleSearch();
    expect(options().length).toBe(2);

    let escapedToParent = false;
    fixture.nativeElement.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        escapedToParent = true;
      }
    });
    key('Escape');

    expect(options().length).toBe(0);
    // One Escape, one layer: the edit dialog's modal handler must not also
    // close over the same press.
    expect(escapedToParent).toBeFalse();
  });

  it('a failed lookup leaves exactly the plain text input this replaced', async () => {
    search.and.rejectWith(new Error('photon down'));

    type('Kyoto');
    await settleSearch();

    expect(options().length).toBe(0);
    expect(fixture.componentInstance.form.getRawValue().location)
      .withContext('free text keeps working with the service dead')
      .toBe('Kyoto');
  });

  it('takes its initial text from the form, as the edit dialog requires', () => {
    fixture.componentInstance.form.patchValue({ location: 'Lake Tahoe, CA' });
    fixture.detectChanges();

    expect(input().value).toBe('Lake Tahoe, CA');
    expect(search).withContext('programmatic writes are not typing').not.toHaveBeenCalled();
  });
});
