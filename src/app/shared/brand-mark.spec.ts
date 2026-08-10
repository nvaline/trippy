import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BrandMarkComponent, BrandMarkSize } from './brand-mark.component';

/**
 * F-230: five signed-out screens had drifted into three brands. The fix is one
 * component, so these specs pin the properties that made the drift visible —
 * one mark, one capitalisation, live text — rather than exact class strings,
 * which would just restate the template.
 */
@Component({
  imports: [BrandMarkComponent],
  template: `<app-brand-mark [size]="size" [stacked]="stacked" />`,
})
class HostComponent {
  size: BrandMarkSize = 'sm';
  stacked = false;
}

describe('BrandMarkComponent', () => {
  let fixture: ComponentFixture<HostComponent>;

  async function render(size: BrandMarkSize, stacked = false): Promise<void> {
    // Reset first: several specs below render more than once to compare sizes,
    // and TestBed refuses to be reconfigured once a component exists.
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.size = size;
    fixture.componentInstance.stacked = stacked;
    fixture.detectChanges();
  }

  const img = () => fixture.nativeElement.querySelector('img') as HTMLImageElement;
  const wordmark = () => fixture.nativeElement.querySelector('span') as HTMLSpanElement;

  it('renders the wordmark as live text, lowercase', async () => {
    // The login screen's composite image had "Trippy" capitalised and baked
    // into pixels, so it could neither theme nor scale.
    await render('md');
    expect(wordmark().textContent!.trim()).toBe('trippy');
  });

  it('uses the pin, never the composite logo', async () => {
    await render('md');
    expect(img().getAttribute('src')).toContain('trippy_logo_icon');
    expect(img().getAttribute('src')).not.toContain('logo_full');
  });

  it('asks for the file sized for the slot, not one file for all three', async () => {
    // F-263: a single 1024px, 1.4 MB PNG served every size, including the
    // 40px header. Each size now names its own 2x asset.
    for (const [size, file] of [
      ['sm', 'trippy_logo_icon-80.png'],
      ['md', 'trippy_logo_icon-112.png'],
      ['lg', 'trippy_logo_icon-256.png'],
    ] as const) {
      await render(size);
      expect(img().getAttribute('src')).withContext(size).toBe(`assets/images/${file}`);
    }
  });

  it('declares the rendered size, so the layout does not shift around it', async () => {
    await render('sm');
    expect(img().getAttribute('width')).toBe('40');
    expect(img().getAttribute('height')).toBe('40');

    await render('lg');
    expect(img().getAttribute('width')).toBe('128');
    expect(img().getAttribute('height')).toBe('128');
  });

  it('leaves the image alt empty, because the wordmark beside it is the name', async () => {
    await render('lg');
    expect(img().getAttribute('alt')).toBe('');
  });

  it('carries the wordmark at every size', async () => {
    for (const size of ['sm', 'md', 'lg'] as BrandMarkSize[]) {
      await render(size);
      expect(wordmark().textContent!.trim())
        .withContext(`size=${size} — signup/forgot/reset used to show a bare pin`)
        .toBe('trippy');
    }
  });

  it('scales the mark and the wordmark together', async () => {
    const heights: number[] = [];
    const fontSizes: number[] = [];
    for (const size of ['sm', 'md', 'lg'] as BrandMarkSize[]) {
      await render(size);
      heights.push(img().getBoundingClientRect().height);
      fontSizes.push(parseFloat(getComputedStyle(wordmark()).fontSize));
    }

    expect(heights[0]).toBeLessThan(heights[1]);
    expect(heights[1]).toBeLessThan(heights[2]);
    expect(fontSizes[0]).toBeLessThan(fontSizes[1]);
    expect(fontSizes[1]).toBeLessThan(fontSizes[2]);
  });

  it('stacks for the hero and sits inline everywhere else', async () => {
    await render('lg', true);
    expect(getComputedStyle(fixture.nativeElement.querySelector('app-brand-mark')).flexDirection).toBe('column');

    await render('sm', false);
    expect(getComputedStyle(fixture.nativeElement.querySelector('app-brand-mark')).flexDirection).toBe('row');
  });
});
