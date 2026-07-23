# my-app

Cross-platform mobile app targeting Google Play (Android) and the App Store (iOS), built with [NativeScript](https://nativescript.org/) + TypeScript.

App concept/features: **TBD** — this is a fresh scaffold, not yet scoped. Update this section once the app's purpose is decided.

## Stack

- **Framework:** NativeScript 9 (native rendering, not WebView-based), TypeScript flavor (`--ts` template — no Angular/Vue layer)
- **App ID:** `org.nickvaline.myapp`
- **Entry point:** `app/app.ts`
- **Config:** `nativescript.config.ts`
- **Bundler:** `@nativescript/webpack`

## Directory layout

- `app/` — application source (TS, XML views, CSS)
- `App_Resources/` — per-platform native resources (icons, splash screens, `AndroidManifest.xml`, `Info.plist`)
- `hooks/` — NativeScript CLI build hooks (generated, don't hand-edit)
- `nativescript.config.ts` — app id, asset paths, per-platform native config

## Common commands

```
ns run android          # build + run on connected device/emulator
ns run ios              # build + run (macOS only, see iOS section)
ns build android        # produce an APK/AAB without running
ns build ios            # produce an .ipa (macOS only)
ns doctor android       # diagnose Android toolchain issues
ns clean                # wipe platform build artifacts if things get stuck
```

## Dependencies

### Node / CLI — done
- Node v22.16.0, npm 11.4.2 (already present on this machine)
- NativeScript CLI installed globally: `npm install -g nativescript` (`ns --version` → 9.0.6)

### Android — in progress
- **JDK 17** (Microsoft Build of OpenJDK) — installed via `winget install --id Microsoft.OpenJDK.17`, at `C:\Program Files\Microsoft\jdk-17.0.19.10-hotspot`. `JAVA_HOME` set as a User env var.
- **Android Studio / SDK** — installed via `winget install --id Google.AndroidStudio`. After install:
  1. Launch Android Studio once to run its first-time setup wizard (installs SDK platform-tools, a platform image, and build-tools).
  2. Set `ANDROID_HOME` (User env var) to the SDK path it installs to — typically `%LOCALAPPDATA%\Android\Sdk`.
  3. Add `%ANDROID_HOME%\platform-tools` and `%ANDROID_HOME%\cmdline-tools\latest\bin` to `PATH`.
  4. Re-run `ns doctor android` — it should report a clean environment.
  5. For an emulator, create an AVD in Android Studio's Device Manager (or `avdmanager`).

### iOS — needs a Mac
Local iOS builds require Xcode, which only runs on macOS — **not possible directly on this Windows machine**. Options once the app is ready for iOS:
- Build on a physical Mac (or a rented cloud Mac — MacStadium, Scaleway, AWS EC2 Mac instances).
- Use a CI service with macOS runners to build/sign/upload — e.g. GitHub Actions (`macos-latest`), Codemagic, or Bitrise. Codemagic has first-class NativeScript support and is usually the least setup effort.
- `ns run ios` / `ns build ios` will simply fail on Windows — this is expected until one of the above is wired up.

### Store accounts (not yet created)
- **Google Play:** requires a Google Play Console developer account (one-time $25 fee) — needed before you can upload a build, even for internal testing tracks.
- **Apple App Store:** requires an Apple Developer Program account ($99/year) — needed for provisioning profiles/signing, not just final submission.

## Git

Repo was initialized automatically by `ns create` with an initial commit. Working tree is clean as of scaffold time.

## Open decisions

- **App concept/features** — not yet defined.
- **UI flavor** — plain TypeScript was chosen over Angular/Vue NativeScript flavors; revisit if the app grows complex enough to want a component framework.
- **iOS build pipeline** — no Mac/CI wired up yet; pick one before iOS work starts.
