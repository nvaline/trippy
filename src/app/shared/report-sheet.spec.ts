import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReportSheetComponent } from './report-sheet.component';
import { ReportService } from '../core/report.service';

/**
 * The report sheet (F-271).
 *
 * Two things are worth pinning, and the second is the unusual one.
 *
 * The first is ordinary: the sheet must send the identifiers it was given, or
 * a report lands against the wrong thing and the server's belongs-to check
 * rejects it for reasons nobody can debug from the UI.
 *
 * The second is the **copy**. There is no moderation team and no review queue,
 * so a confirmation promising review would be a service level nobody is on the
 * hook for — the sort of claim that is cheap to write, impossible to notice
 * once written, and read by someone at the worst moment of their trip. It is
 * asserted here because no other check in this repository could catch it.
 */
describe('report sheet', () => {
  let fixture: ComponentFixture<ReportSheetComponent>;
  let filed: unknown[];
  let succeed: boolean;

  function text(): string {
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  function button(label: RegExp): HTMLButtonElement {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).find((b) =>
      label.test((b as HTMLButtonElement).textContent ?? ''),
    ) as HTMLButtonElement;
  }

  beforeEach(async () => {
    filed = [];
    succeed = true;

    await TestBed.configureTestingModule({
      imports: [ReportSheetComponent],
      providers: [
        {
          provide: ReportService,
          useValue: {
            submitting: () => false,
            error: () => null,
            report: (input: unknown) => {
              filed.push(input);
              return Promise.resolve(succeed);
            },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ReportSheetComponent);
    fixture.componentRef.setInput('experienceId', 'exp-1');
    fixture.componentRef.setInput('kind', 'message');
    fixture.componentRef.setInput('targetId', 'msg-9');
    fixture.componentRef.setInput('label', 'this message');
    fixture.detectChanges();
  });

  it('files the report against exactly what it was pointed at', async () => {
    button(/send report/i).click();
    await fixture.whenStable();

    expect(filed.length).toBe(1);
    expect(filed[0]).toEqual(
      jasmine.objectContaining({ experienceId: 'exp-1', kind: 'message', targetId: 'msg-9' }),
    );
  });

  it('defaults to a reason rather than filing an empty one', async () => {
    // The server's check constraint would refuse a null reason, and the refusal
    // would reach the user as a generic failure. Better to arrive with one.
    button(/send report/i).click();
    await fixture.whenStable();

    expect(filed[0]).toEqual(jasmine.objectContaining({ reason: jasmine.any(String) }));
  });

  it('confirms only what actually happened', async () => {
    button(/send report/i).click();
    await fixture.whenStable();
    fixture.detectChanges();

    const confirmation = text();
    expect(confirmation).toContain('organiser has been notified');
    // The remedy that does not depend on anyone acting.
    expect(confirmation).toMatch(/leave it at any time/i);
  });

  it('promises no review, investigation or action', async () => {
    // The guard. Any of these words would commit a one-person project to a
    // moderation process it does not have, in front of a user who is already
    // upset.
    button(/send report/i).click();
    await fixture.whenStable();
    fixture.detectChanges();

    for (const overpromise of [/we('| wi)ll review/i, /investigat/i, /within \d+ (hours|days)/i, /our team/i]) {
      expect(text()).withContext(`confirmation promises: ${overpromise}`).not.toMatch(overpromise);
    }
  });

  it('claims only the remedy the organiser actually has for this kind', async () => {
    // F-271 shipped "who can remove content and members". The content half was
    // false for everything the organiser did not write — the schema has no
    // organiser moderation right at all. F-146 made it true for chat only, by
    // authorising the trip's creator in delete_chat_message().
    //
    // The fixture is pointed at a `message`, so the specific remedy is correct
    // here; the generic branch is asserted below.
    expect(text()).toMatch(/delete the message/i);
    expect(text()).withContext('no unqualified claim about "content"').not.toMatch(/remove content/i);
  });

  it('drops the delete claim for the kinds nobody can delete', async () => {
    fixture.componentRef.setInput('kind', 'media');
    fixture.componentRef.setInput('label', 'this photo');
    fixture.detectChanges();

    expect(text()).not.toMatch(/delete the (message|photo)/i);
    expect(text()).toMatch(/remove members/i);
  });

  it('says the reporter is not named, because that is what makes it usable', async () => {
    // In a group of friends, attribution is what stops people reporting at all.
    // The database honours this — the notification body never includes
    // reporter_id — and the sheet has to say so or nobody knows.
    expect(text()).toMatch(/your name is not included/i);
  });

  it('stays open when filing fails, so the report is not silently lost', async () => {
    succeed = false;

    button(/send report/i).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).not.toContain('organiser has been notified');
    expect(button(/send report/i)).toBeTruthy();
  });
});
