import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DeadEndComponent } from './dead-end.component';

/**
 * The one dead-end treatment (F-106).
 *
 * Four dead-end states once had four hand-rolled treatments; this component is
 * the pattern extracted, and these specs pin the two choices a future edit
 * could quietly lose: the TONE distinction (an error worth retrying looks
 * different from a fact worth accepting), and that actions project through —
 * a dead end with no way out is the original finding.
 */
describe('DeadEndComponent', () => {
  @Component({
    template: `
      <app-dead-end [tone]="tone" [heading]="heading" [message]="message">
        <a href="/somewhere">A way out</a>
      </app-dead-end>
    `,
    imports: [DeadEndComponent],
  })
  class Host {
    tone: 'error' | 'info' = 'info';
    heading = 'Nothing here';
    message: string | null = 'It may have moved.';
  }

  function render(setup: Partial<Host> = {}): HTMLElement {
    TestBed.configureTestingModule({ imports: [Host] });
    const fixture = TestBed.createComponent(Host);
    Object.assign(fixture.componentInstance, setup);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('renders heading, message, and the projected way out', () => {
    const host = render();

    expect(host.textContent).toContain('Nothing here');
    expect(host.textContent).toContain('It may have moved.');
    expect(host.querySelector('a[href="/somewhere"]')).withContext('a dead end must offer a way out').not.toBeNull();
  });

  it('error tone alarms; info tone does not', () => {
    // "This trip was deleted" is a fact — rose styling would read as one more
    // thing to fix. "Couldn't load" might work on retry — gray would undersell.
    const error = render({ tone: 'error' });
    expect(error.querySelector('.text-rose-500, .text-rose-400')).not.toBeNull();

    TestBed.resetTestingModule();
    const info = render({ tone: 'info' });
    expect(info.querySelector('.text-rose-500, .text-rose-400')).toBeNull();
  });

  it('omits the message block entirely when there is none', () => {
    const host = render({ message: null });

    expect(host.querySelectorAll('p').length).withContext('only the heading paragraph').toBe(1);
  });
});
