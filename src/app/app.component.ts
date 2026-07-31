import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ThemeService } from './core/theme.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  imports: [RouterOutlet],
})
export class AppComponent {
  // Injected only to instantiate the singleton at startup, so it applies
  // the stored theme preference immediately rather than on first use.
  private readonly themeService = inject(ThemeService);
}
