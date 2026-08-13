import {
  ChangeDetectionStrategy,
  Component,
  forwardRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { Coordinates } from '../map/geocoding.service';
import { LocationSearchService, LocationSuggestion } from './location-search.service';

/**
 * A location text input that suggests real places as you type (Photon — see
 * LocationSearchService for why not Nominatim).
 *
 * A ControlValueAccessor, so both forms keep their `formControlName="location"`
 * untouched: to the form this IS a text input, and the suggestions are an
 * overlay on top. Two rules define the contract:
 *
 * - **Free text always works.** Picking a suggestion is an upgrade, never a
 *   requirement — no suggestion, no network, no Photon at all leaves exactly
 *   the input this replaced.
 * - **Coordinates only mean something while the text is the picked text.**
 *   Picking emits the place's coordinates through `coordsChange`; ANY
 *   keystroke afterwards emits null, because coordinates for text the user
 *   has since edited are a stale cache — the same rule update_experience
 *   already applies server-side when it clears lat/lng on a location change.
 *
 * Debounce and a 3-character floor keep the request volume honest against a
 * free service, and each keystroke aborts the in-flight request so a slow
 * answer for "Kyo" can never paint over the results for "Kyoto".
 */
@Component({
  selector: 'app-location-autocomplete',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => LocationAutocompleteComponent),
      multi: true,
    },
  ],
  template: `
    <div class="relative">
      <input
        [id]="inputId()"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        [attr.data-modal-initial-focus]="modalInitialFocus() ? '' : null"
        [attr.aria-expanded]="open()"
        [attr.aria-controls]="inputId() + '-listbox'"
        [attr.aria-activedescendant]="activeIndex() >= 0 ? inputId() + '-option-' + activeIndex() : null"
        [value]="text()"
        (input)="onInput($any($event.target).value)"
        (keydown)="onKeydown($event)"
        (blur)="onBlur()"
        maxlength="200"
        [placeholder]="placeholder()"
        [disabled]="disabled()"
        autocomplete="off"
        [class]="inputClass()"
      />
      @if (open() && suggestions().length > 0) {
        <ul
          [id]="inputId() + '-listbox'"
          role="listbox"
          aria-label="Location suggestions"
          class="absolute z-20 left-0 right-0 mt-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg overflow-hidden"
        >
          @for (suggestion of suggestions(); track suggestion.label; let i = $index) {
            <li
              [id]="inputId() + '-option-' + i"
              role="option"
              [attr.aria-selected]="i === activeIndex()"
            >
              <!-- mousedown, not click: it fires before the input's blur, so
                   picking never races the dropdown closing under the cursor. -->
              <button
                type="button"
                tabindex="-1"
                (mousedown)="$event.preventDefault(); pick(suggestion)"
                class="w-full text-left px-3 py-2 text-sm truncate"
                [class]="
                  i === activeIndex()
                    ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                    : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
                "
              >
                {{ suggestion.label }}
              </button>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class LocationAutocompleteComponent implements ControlValueAccessor {
  private readonly locationSearch = inject(LocationSearchService);

  readonly inputId = input('location');
  readonly placeholder = input('');
  /** The host form's input styling, so this renders identically to the field it replaces. */
  readonly inputClass = input('');
  /**
   * Marks the INNER input for appModal's initial-focus lookup — the attribute
   * must sit on the focusable element itself, and a static attribute on this
   * component's host would mark something focus() silently ignores.
   */
  readonly modalInitialFocus = input(false);

  /**
   * The picked place's coordinates, or null the moment the text stops being
   * the picked text. The parent holds the latest value and decides what to do
   * with it at submit time.
   */
  readonly coordsChange = output<Coordinates | null>();

  protected readonly text = signal('');
  protected readonly suggestions = signal<LocationSuggestion[]>([]);
  protected readonly open = signal(false);
  protected readonly activeIndex = signal(-1);
  protected readonly disabled = signal(false);

  private onChange: (value: string) => void = () => undefined;
  private onTouched: () => void = () => undefined;
  private debounceHandle: ReturnType<typeof setTimeout> | null = null;
  private inFlight: AbortController | null = null;

  /** Below this, a query is too ambiguous to spend a request on. */
  private static readonly MIN_QUERY_LENGTH = 3;
  private static readonly DEBOUNCE_MS = 300;

  // ---- ControlValueAccessor ------------------------------------------------

  writeValue(value: string | null): void {
    this.text.set(value ?? '');
    this.close();
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }

  // ---- typing, picking, closing -------------------------------------------

  protected onInput(value: string): void {
    this.text.set(value);
    this.onChange(value);
    // Typed text is not a picked place. Emitting on every keystroke is
    // deliberate: the parent must never be left holding coordinates for text
    // that no longer matches them.
    this.coordsChange.emit(null);
    this.scheduleSearch(value);
  }

  protected pick(suggestion: LocationSuggestion): void {
    this.text.set(suggestion.label);
    this.onChange(suggestion.label);
    this.coordsChange.emit({ lat: suggestion.lat, lng: suggestion.lng });
    this.close();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (!this.open() || this.suggestions().length === 0) {
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.activeIndex.set((this.activeIndex() + 1) % this.suggestions().length);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.activeIndex.set((this.activeIndex() - 1 + this.suggestions().length) % this.suggestions().length);
        break;
      case 'Enter': {
        // Only intercepted while the list is open with a highlighted row —
        // otherwise Enter keeps meaning "submit the form", which is what it
        // means in a plain text input.
        const active = this.suggestions()[this.activeIndex()];
        if (active) {
          event.preventDefault();
          this.pick(active);
        }
        break;
      }
      case 'Escape':
        // Close the dropdown WITHOUT letting the key reach the edit dialog's
        // modal handler — one Escape, one layer.
        event.preventDefault();
        event.stopPropagation();
        this.close();
        break;
    }
  }

  protected onBlur(): void {
    this.onTouched();
    this.close();
  }

  private scheduleSearch(value: string): void {
    if (this.debounceHandle !== null) {
      clearTimeout(this.debounceHandle);
      this.debounceHandle = null;
    }
    this.inFlight?.abort();

    if (value.trim().length < LocationAutocompleteComponent.MIN_QUERY_LENGTH) {
      this.close();
      return;
    }

    this.debounceHandle = setTimeout(() => {
      this.debounceHandle = null;
      void this.runSearch(value);
    }, LocationAutocompleteComponent.DEBOUNCE_MS);
  }

  private async runSearch(value: string): Promise<void> {
    const controller = new AbortController();
    this.inFlight = controller;

    const results = await this.locationSearch.search(value, controller.signal);

    // A stale answer (aborted, or simply outrun) must not paint the dropdown.
    if (this.inFlight !== controller || controller.signal.aborted) {
      return;
    }
    this.inFlight = null;

    this.suggestions.set(results);
    this.activeIndex.set(-1);
    this.open.set(results.length > 0);
  }

  private close(): void {
    this.open.set(false);
    this.suggestions.set([]);
    this.activeIndex.set(-1);
  }
}
