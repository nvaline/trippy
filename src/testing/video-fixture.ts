/**
 * Real, decodable WebM videos — committed as bytes rather than recorded at test
 * time.
 *
 * ## Why these are constants and not MediaRecorder calls (F-269)
 *
 * Both video specs used to record their own fixture in the browser, which made
 * every run depend on the machine being able to ENCODE video. That failed twice,
 * in two different ways:
 *
 * - **rAF is not a clock.** The first version painted inside a
 *   `requestAnimationFrame` loop, which fires ZERO times on a page that is not
 *   being composited. Patched 2026-08-11 with `captureStream(0)` +
 *   `requestFrame()` — in ONE of the two specs. `video-poster.spec.ts` kept its
 *   rAF loop for another day, unnoticed, because nothing had made it fail yet.
 * - **The patch held locally and not in CI.** On 2026-08-12 CI's Linux headless
 *   Chrome (`--disable-gpu`) produced **110 bytes from 12 explicitly requested
 *   frames**, while the identical spec order passed on Windows Chrome — replayed
 *   with `JASMINE_SEED=53201`, which is what proved it environmental rather than
 *   order-dependent.
 *
 * Every step of that chain is the product behaving correctly: an undecodable
 * video SHOULD be refused, which is exactly what F-140's decode gate is for. The
 * defect was always a fixture whose output depended on the machine running it.
 *
 * So the recording happened once and these bytes are identical everywhere.
 *
 * **They are still genuine videos**, which is the point — `extractVideoPoster` is
 * deliberately not stubbed and has to really decode them. Each was verified at
 * capture time to decode at its declared dimensions with a ~0.6s duration.
 *
 * Note which half was ever fragile. **Encoding** was; decoding is not. VP8 in
 * WebM has a software decoder in every Chrome on every platform, which is why
 * committing the bytes removes the problem rather than relocating it.
 *
 * They are webm rather than mp4 because Chrome cannot encode mp4. Specs needing a
 * `video/mp4` or `video/quicktime` File label it as such: browsers decode by
 * sniffing content rather than trusting the declared type, so that exercises the
 * real branch of the store while staying decodable.
 *
 * Three sizes because the poster specs assert on source dimensions — 320x240
 * round-trips unchanged, and 800x400 must come back fitted to 400x200.
 */
const WEBM_BASE64: Record<string, string> = {
  /** 160x120, 1896 bytes, 0.6s. */
  '160x120':
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAc4EU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZU' +
    'rmtTrIGTTbuLU6uEH0O2dVOsgcFNu4xTq4QcU7trU6yCBybsrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAVSalmoCrXsYMPQkBEiYREG71xTYCGQ2hyb21lV0GGQ2hyb21lFlSua6mup9eBAXPFh4XQSrUjEteDgQFV7oEBhoVW' +
    'X1ZQOOCKsIGguoF4U8CBAR9DtnUBAAAAAAAGWeeBAKBA/KFAroEAAACwCQCdASqgAHgAAAcIhYWImYSIASQQF/0oX8B/AHW4+A/g' +
    'D+gO4AggwFhzK6ndTzLxeVGpRuUe9OwJWZeLcm5l6Z3ZDdPqeFvdGi9M7qeZeL0zup5l1QD++sPBhB81zPxZ+gWZvgRY//+xsXFx' +
    'F+KCLU11v8+//4UYP/emfgCex/+NLL5mxQtv/je1/nf/yA6AFR0Arh/7+amkONtW66QUu3rT9Wtf+8jAAHWhyKbG7oEBpcFQBgCd' +
    'ASqgAHgAAMcIhYWImYSIBAIABiIPBRCcUtKhOKWlQnFLSoTilpUJxS0qE4paVCcUtKhOKWlQmwD+/2/YAKBA6KFAxIEAfADRBgAA' +
    'EAkgAMvAP8BDdBfwH8AXOgyApQIL1zqlYAf1VVVVVScP1isOERIAeHrlVCb4z6qqqqqqqiD+/lZDQbIstPzzU8l/K0Z6fI2P/7mz' +
    '/+5dem/7tp/3gf/u5G/zP/9izHa///2LMdkM5n8in387/+oNL/5IrHqi//7kp/+5dfV/7tp/3bT/u5HF3//9k/uKO//2T+4m8vtX' +
    'zZ/H09/O//ob7h8W37uO/XFppUUdozAcmBE/S5Uj/lvKn/byAAB1oZumme6BAaWUEQIAAxAoABgAGFgv9AAIgIEMsAD7gQCgQMih' +
    'QKSBAPkA8QUAABAJIADDFASHTpAJEwB8EAmEY5SXYOQDnLNOmiOOdSoFa2ZMZzHQ89xy2OQBctj+7o5kdLW0FbOln19jPa7hRbxS' +
    'oi+9Uz//8bv//8dm0e/9ux/9ux/9sj2dj//6afOfXz//pp859eUEavgn2bjP4mP5N/bmRvUTaO/73fn+Tb+TfcMEyRbfLoSpwEf0' +
    'CJ74S3w4/E9X/Tvj+sZQAHWhm6aZ7oEBpZQRAgADEBgAGAAYWC/0AAiAgQywAPuBfKBBE6FA74EBNwDxBwAAEAkgANtgOmD/kvsB' +
    'mwP+A7gFUC/wAscDmAQGmdX9AARtPpP6T+o+xiM6Llk+hMjtn9wqn+kw/MJ9J/Sf1ID+9GyizltC8Yv+zctQPHIxWTP/7BX//Mu/' +
    '+//6+F/2Cv/2Cv68PdHBq3ayYJjlB66v0Zlff+eD+4MEJqcq5ziWsqSfZSb3nX/51ZZV8XdvHa3//2Aj/Piv1h3GI/meuPo9bPwP' +
    '+HvlXfzcf5UA2BjfIZx0scE//So8uW/yafbP/+ciy4s3QVZAtrjJf+pVv969S+ZDxsk0DJTo81foFOtHExByPxpSuCFAdaGbppnu' +
    'gQGllBECAAMQEAAYABhYL/QACICBDLAA+4H5oEDJoUCjgQG0ALEFAAAQCSAAwDMBewIImYw7yAnTSc6VHHHGYyqeTgJYrDkfkzsc' +
    'e5SZg4445OhgAP7xlWeCCJp7B2UwphTEFYRkS4d+4C//8gr//H8Ts//jzv/kFfx8FHJP//7t2kl7Df7t2kl6sJv7RwX8NWXVPrEi' +
    '/evsgVw0qmD///Co///C02YFwIHf2U88CTSIcPEhkEABPQAZGvbll+f2H4leAHWhnKaa7oEBpZUxAgADEAkgAMAAwsF/oABEBAhl' +
    'gAD7ggE3oEENoUDngQIwAFEGAAAQCSAA1eArb/F+gYbAoEvHuQC7X4O8Z8HeLbM8eryL4MextW/W0JlHFkGyh4z4O8ZQ/vxeYovZ' +
    '4EolUr4u7db+9f9vp///Smf//Ne//kV/9JHb+xmYpzF/zlhnVttqC/hSuUBiL4FTRGoi7NNhpJBbraQOuFI+E7TU9tJFaaHaHDPY' +
    'h7paCp1TUIWtAGrYB15e8qeflmP/+nZ//0+7QX/9Oz/+nZ/p5mB1//xjOH/8Ed/xjOH/8C2H+80V/lX/kJQ7+PrL4qsCvQNkktgD' +
    'FeAh/ldc4Y/rEtfQJrKjQeAAdaGcpprugQGllTECAAMQCSAAwADCwX+gAEQECGWAAPuCAbSgQKyhQIaBAm4AEQUAABAJIADAANM8' +
    '/6AArhVVVVVVVVC6u3n8UqJ2/6nzCpVIW33/1VVVKP7w+iGIkaBAWcdUMKsgrwfLcz/921//U5e38O3YGk8dv/1uWz/lFhB/aVn/' +
    '2CLv/k69eFYTaUv0ufqR+aQdhpqb6CcvzQALkNoqcb5FluF5LwhFfcnQAHWhnKaa7oEBpZUxAgADEAkgAMAAwsF/oABEBAhlgAD7' +
    'ggIwHFO7a427i7OBALeG94EB8YHB',
  /** 320x240, 2367 bytes, 0.6s. */
  '320x240':
    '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',
  /** 800x400, 4089 bytes, 0.6s. */
  '800x400':
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAA/JEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZU' +
    'rmtTrIGTTbuLU6uEH0O2dVOsgcNNu4xTq4QcU7trU6yCD7fsrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAVSalmoCrXsYMPQkBEiYREHmmqTYCGQ2hyb21lV0GGQ2hyb21lFlSua6uuqdeBAXPFh4UPA3Us/VyDgQFV7oEBhoVW' +
    'X1ZQOOCMsIIDILqCAZBTwIEBH0O2dQEAAAAAAA7o54EAoET3oUKxgQAAABBLAJ0BKiADkAEGBwiFhYiZhIggAiJG1DoIRFosWFqQ' +
    'u0qBZLteLk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyH' +
    'vtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32' +
    'ych77ZOQ99snIe+2TkPfbJyHvtkxEJ0RMit0DuQ8fAMWgmnjzjyX3/2995o8l9/9vfeaPJff/b33mjyX3cT3Ie/VMi+l2vFych77' +
    'ZOQ99snIe+2TkPfbSFlubXi5OQ99snIe+2TkPfbJyHvtk7Tk3Ie+2TkPfbJyHvtk5D32ych77ZO05NyHvtk5D32ych77ZOQ99snI' +
    'e+2TtOTch77ZOQ99snIe+2TkPfbJyHvtk7Tk3Ie+2TkPfbJyHvtk5D32ych77ZO05NyHvtk5D32ych77ZOQ99snCkH035T0DuQ8f' +
    'AMEBePX5iIuTkPfbJyHvtk5D32ych76wnYTsJ2E9ziIuTkPfbJyHvtk5D32ych77ZOQ9+AxteLk5D32ych77ZOQ99snIe+2TkPoq' +
    'qWlQLJdrxcnIe+2TkPfbJyHvtk5IIDbm14uTkPfbJyHvtk5D32ych77ZQQw4QXaVAsl2vFych77ZOQ99snIe+3OpvFych77ZOQ99' +
    'snIe+2TkPfbJyHwIyLSoFku14uTkPfbJyHvtk5D32yciIhtza8XJyHvtk5D32ych77ZOFAD+ctH8SdBP87cfeIKJu7FnUsosN9xO' +
    'e/AbYCduNV5vZZfXYNdLB3NHfNqGQuYro2vjpeIybieu+A3b4ofU6p+zluyoTdY0ou5uYAB1oUI/pkI87oEBpUI2EEUAnQEqIAOQ' +
    'AQqHCIWFiJmEiDgCAAYWBPcGgWSfa9ubJzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7' +
    'Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7' +
    'Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7' +
    'Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7' +
    'Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7' +
    'Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7' +
    'Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7' +
    'Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7Jzh7JzhkAP7rrgCgQZGhQVCBAIgA0RkAGBD0ABtyXTmMUBIcn+EtyABnl5nNZTK3r80dvc3J' +
    'ubm5Nzc3Jubm5Nzc3Jubm5Nzc3Jubm5Nzc3Jubm5Nzc3JtPunIJL3K7DfMrsN8fv2VTNtKDAfubaUF91t6uO3f17vm5N/NcnlHcb' +
    '25uUBwZ4Lxvbm5QHBngvG9ublAcGeC8b25uUBwZ4Lxvbm5QHBngvG9ubk2/1cvd+5XYb5ldhYHv8u3NzeNmZyJubm5Nzc3KOAm5u' +
    'bqCubk3Oqc3Nzcv8zcm5v725uTdGvzcm5mD6XmP8K0wOVq7escNv/2dqoojoFVN7jvBUBcL16y6b0/ZLZLPawi7kWweS5kPCjyNB' +
    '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' +
    'MPRA/dfefvP3n7z95+8/eQgvH4HrHrHrHrHrHrHshqqqqqqfgPo95vmCEuri2KwHP79hXk/XvF6K/6Hrm8paU/OYcFt/yK/oVvpc' +
    '4f/U6vvp/ygVSZEM1xasKG54j797qSZeeO3OdbS4fjJ//gRVhT2hHwi7BpTaNLgrhGRxy4knltP/lDu1qLLuUbXdrt87q/Uif+Z3' +
    '3eD6uT19dgZYp+WM0zXecyCdoO/1VNeo4X4zzpdr/gXocRxAG2ABqX4pVUrloul2uwAAdaFBBqZBA+6BAaVA/VEHACoQvAAe7gMN' +
    '4D//vlMB//4ejeKNuY3cgBDAABAAAgPG41FomEIZBH49HI1GIpEQhCIA/HY3GotEvgDNb33vvvfe+9997733vvvfe+9997733vvv' +
    'fe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+999773' +
    '3vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+9997733vvvfe+99' +
    '97733vvvfe+9997733vvveD7ggH8HFO7a427i7OBALeG94EB8YHD',
};

/** Sizes available, as `WxH`. Exported so a spec cannot ask for one that isn't here. */
export type VideoFixtureSize = '160x120' | '320x240' | '800x400';

function webmBytes(size: VideoFixtureSize): Uint8Array {
  const b64 = WEBM_BASE64[size];
  if (!b64) {
    throw new Error(`no video fixture for ${size}`);
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** The fixture as a Blob, for callers that want raw video bytes. */
export function videoBlob(size: VideoFixtureSize = '160x120', type = 'video/webm'): Blob {
  return new Blob([webmBytes(size) as unknown as BlobPart], { type });
}

/**
 * The fixture as a File under any name and declared type.
 *
 * The declared type is a label only — the bytes are always WebM, and that is the
 * point. What the store does with `.mov` versus `.mp4` is a branch on the File's
 * type; what the decoder does is a function of the bytes.
 */
export function videoFile(name: string, type: string, size: VideoFixtureSize = '160x120'): File {
  return new File([webmBytes(size) as unknown as BlobPart], name, { type });
}
