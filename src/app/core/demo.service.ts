import { Injectable, signal } from '@angular/core';

/**
 * Is this session the shared, read-only demo account?
 *
 * Deliberately a service with NO injected dependencies. Every existing spec
 * hand-stubs `AuthService` with exactly the members its component reads
 * (`{ userId }`, `{ profile }`), and a demo flag that lived on `AuthService`
 * would break each of them the moment a template read it. This one is
 * constructible anywhere — the Supabase fetch wrapper included — and defaults
 * to `false`, so no spec has to know it exists.
 *
 * `AuthService` is the only writer: it asks the database (`is_demo_user()`)
 * once per session change and sets the answer here. The UI reads it to refuse
 * politely before a request is spent; the database refuses regardless
 * (`docs/areas/demo.md` — the trigger is the boundary, this is the UX).
 */
@Injectable({ providedIn: 'root' })
export class DemoService {
  private readonly _isDemo = signal(false);
  readonly isDemo = this._isDemo.asReadonly();

  set(isDemo: boolean): void {
    this._isDemo.set(isDemo);
  }
}
