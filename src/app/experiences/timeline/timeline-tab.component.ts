import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ExperienceContext } from '../shell/experience-context';
import { TimelinePhotoStore } from './timeline-photo.store';
import { ModalDirective } from '../../shared/modal.directive';
import { groupPhotosByDay, photoLinkLabel, timelineDayView } from './timeline-grouping';
import { DemoService } from '../../core/demo.service';
import { DEMO_REFUSAL } from '../../core/demo-requests';

/**
 * Whether to offer "Take a photo" as a distinct choice.
 *
 * The camera is opened by the `capture` attribute on a file input, and
 * `capture` is **ignored outright by desktop browsers** — the picker opens
 * instead. So a camera option there is not a degraded feature, it is a button
 * that does something other than what it says (F-106's shape).
 *
 * There is no capability query for `capture` support, so this asks the closest
 * honest question the platform does answer: is the primary pointer a finger?
 * That is a media query about the device in front of us rather than a guess
 * from a user-agent string, which is the rule F-274 established when the HEVC
 * probe had to decide the same kind of thing.
 *
 * It is a proxy, and the failure directions are deliberately lopsided. A false
 * negative (a touch device reporting fine) costs the shortcut and leaves the
 * library path, which still reaches the camera through the OS sheet. A false
 * positive costs nothing at all: `capture` is ignored and the user gets the
 * file picker — the very thing the other option does.
 */
export function primaryPointerIsCoarse(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

@Component({
  selector: 'app-timeline-tab',
  templateUrl: './timeline-tab.component.html',
  imports: [RouterLink, ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TimelineTabComponent {
  protected readonly photos = inject(TimelinePhotoStore);

  constructor() {
    // Constructed per navigation; the store is not (F-113).
    this.photos.refresh();
  }
  protected readonly experienceId = inject(ExperienceContext).experience?.id ?? '';

  /** The grid, grouped into days (F-110). See `timeline-grouping.ts`. */
  private readonly days = computed(() => groupPhotosByDay(this.photos.photos()));

  /**
   * Days a "+N" tile has been expanded for, by date key. Component state on
   * purpose: the tab is recreated per navigation, so expansion resets on a tab
   * switch — acceptable, and it keeps the store's public surface unchanged.
   */
  protected readonly expandedDays = signal<ReadonlySet<string>>(new Set());

  protected readonly dayViews = computed(() =>
    this.days().map((day) => timelineDayView(day, this.expandedDays().has(day.date))),
  );

  protected expandDay(date: string): void {
    this.expandedDays.update((expanded) => new Set(expanded).add(date));
  }

  protected readonly photoLabel = photoLinkLabel;

  // ---- where the media comes from -----------------------------------------
  //
  // The FAB used to be a <label> around one input with no `capture`, on the
  // reasoning that the OS picker already offers library-or-camera through a
  // single control. It does — but only as the OS chooses to present it, and
  // only after a tap that gives no hint either is coming. This makes the
  // choice the app's own, and makes the camera one tap rather than two.

  private readonly libraryInput = viewChild<ElementRef<HTMLInputElement>>('libraryInput');
  private readonly cameraInput = viewChild<ElementRef<HTMLInputElement>>('cameraInput');

  /**
   * Read once, at construction: a device does not change its primary pointer
   * mid-session, and a signal recomputed per render would query the media
   * engine on every change-detection pass for an answer that cannot move.
   */
  protected readonly canUseCamera = primaryPointerIsCoarse();

  protected readonly sourceSheetOpen = signal(false);

  /**
   * The FAB. Where the camera is real, ask; where it is not, go straight to
   * the picker — a "choice" between one option and a cancel is not a choice,
   * and it would put a tap in front of every desktop upload for nothing.
   */
  protected onAddMedia(): void {
    if (this.refuseInDemo()) {
      return;
    }
    if (this.canUseCamera) {
      this.sourceSheetOpen.set(true);
    } else {
      this.libraryInput()?.nativeElement.click();
    }
  }

  private readonly demo = inject(DemoService);

  /**
   * Demo mode's refusal for the one action here the interceptor cannot catch
   * in time: an OS file dialog opens before any request exists, so a demo
   * visitor would pick photos that then fail to upload. Refused at the tap
   * instead, in the tab's own alert line — the store's `photoError` is the
   * store's to set.
   */
  protected readonly demoRefusal = signal<string | null>(null);

  private refuseInDemo(): boolean {
    if (!this.demo.isDemo()) {
      return false;
    }
    this.demoRefusal.set(DEMO_REFUSAL);
    return true;
  }

  protected closeSourceSheet(): void {
    this.sourceSheetOpen.set(false);
  }

  /**
   * Both sheet actions close it first and open the picker second. The click
   * still counts as inside the user's gesture — which is what lets a file
   * dialog open at all — and closing after would leave the sheet sitting
   * behind a modal OS picker with no way to reach it.
   */
  protected pickFromLibrary(): void {
    this.sourceSheetOpen.set(false);
    if (this.refuseInDemo()) {
      return;
    }
    this.libraryInput()?.nativeElement.click();
  }

  protected takePhoto(): void {
    this.sourceSheetOpen.set(false);
    if (this.refuseInDemo()) {
      return;
    }
    this.cameraInput()?.nativeElement.click();
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';

    if (files.length > 0) {
      this.photos.uploadPhotos(files);
    }
  }
}
