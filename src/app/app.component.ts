import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ThemeService } from './core/theme.service';
import { VersionGateService } from './core/version-gate.service';
import { DeadEndComponent } from './shared/dead-end.component';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  imports: [RouterOutlet, DeadEndComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  // Injected only to instantiate the singleton at startup, so it applies
  // the stored theme preference immediately rather than on first use.
  private readonly themeService = inject(ThemeService);
  // WP-A5: the forced-upgrade gate. Blocked() is always false on web.
  protected readonly versionGate = inject(VersionGateService);
}
