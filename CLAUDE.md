# trippy

Cross-platform mobile app targeting Google Play (Android) and the App Store (iOS), built with [NativeScript](https://nativescript.org/) + TypeScript.

App concept/features: **TBD** — this is a fresh scaffold, not yet scoped. Update this section once the app's purpose is decided.

## Stack

- **Framework:** NativeScript 9 (native rendering, not WebView-based), TypeScript flavor (`--ts` template — no Angular/Vue layer)
- **App ID:** `org.nickvaline.trippy`
- **Entry point:** `app/app.ts`
- **Config:** `nativescript.config.ts`
- **Bundler:** `@nativescript/webpack`

## Directory layout

- `app/` — application source (TS, XML views, CSS)
- `App_Resources/` — per-platform native resources (icons, splash screens, `AndroidManifest.xml`, `Info.plist`)
- `hooks/` — NativeScript CLI build hooks (generated, don't hand-edit)
- `nativescript.config.ts` — app id, asset paths, per-platform native config

## Common commands

On this machine, Android commands need the `--gradlePath` workaround (see below):

```
ns run android --gradlePath "C:\Users\Nick\projects\trippy\platforms\android\gradlew.bat"    # build + run on connected device/emulator
ns build android --gradlePath "C:\Users\Nick\projects\trippy\platforms\android\gradlew.bat"   # produce an APK/AAB without running
ns run ios               # build + run (macOS only, see iOS section)
ns build ios             # produce an .ipa (macOS only)
ns doctor android         # diagnose Android toolchain issues
ns clean                  # wipe platform build artifacts if things get stuck
```

To launch the emulator manually: `emulator -avd Pixel_API_35` (requires `%ANDROID_HOME%\emulator` on `PATH`).

## Dependencies

### Node / CLI — done
- Node v22.16.0, npm 11.4.2 (already present on this machine)
- NativeScript CLI installed globally: `npm install -g nativescript` (`ns --version` → 9.0.6)

### Android — done, verified with a real build
- **JDK 17** (Microsoft Build of OpenJDK) — installed via `winget install --id Microsoft.OpenJDK.17`, at `C:\Program Files\Microsoft\jdk-17.0.19.10-hotspot`. `JAVA_HOME` set as a User env var.
- **Android Studio** — installed via `winget install --id Google.AndroidStudio` (IDE only; no bundled SDK).
- **Android SDK** — installed headlessly (no need to run the Studio first-launch wizard):
  1. Downloaded `commandlinetools-win-*_latest.zip` from `https://dl.google.com/android/repository/` (the exact build number is looked up from Google's `repository2-3.xml` manifest, not hardcoded) and laid it out at `%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest`.
  2. `ANDROID_HOME` set (User env var) to `%LOCALAPPDATA%\Android\Sdk`. `PATH` extended with `%JAVA_HOME%\bin`, `%ANDROID_HOME%\platform-tools`, `%ANDROID_HOME%\cmdline-tools\latest\bin` (also persisted as User env vars).
  3. Accepted all SDK licenses and installed `platform-tools`, `platforms;android-35`, `build-tools;35.0.0`, `emulator`, and `system-images;android-35;google_apis;x86_64` via `sdkmanager`.
  4. Created an AVD (`Pixel_API_35`) via `avdmanager`.
  5. Ran `ns platform add android` to add the `@nativescript/android` runtime to this project.
  6. `ns doctor android` reports **no issues**.

  **Note:** newly-opened terminals need `JAVA_HOME`/`ANDROID_HOME`/`PATH` to actually be picked up — they were persisted as User env vars, but a shell open before this setup won't see them until restarted.

- **Known machine-specific gotcha:** this machine has `NoDefaultCurrentDirectoryInExePath` set (a Windows security hardening setting that stops `cmd.exe` from resolving executables/batch files against the current directory). This breaks NativeScript's default Gradle invocation, which calls bare `gradlew.bat` relying on cwd search — it fails with `'gradlew.bat' is not recognized as an internal or external command` even though the file is right there. **Do not disable this env var** — it's a legitimate security setting (blocks current-directory hijacking) and disabling it system-wide isn't worth it for one tool.
  **Workaround:** always pass an absolute `--gradlePath`, e.g.:
  ```
  ns build android --gradlePath "C:\Users\Nick\projects\trippy\platforms\android\gradlew.bat"
  ns run android --gradlePath "C:\Users\Nick\projects\trippy\platforms\android\gradlew.bat"
  ```
  Verified working end-to-end this way — build output: `platforms/android/app/build/outputs/apk/debug/app-debug.apk`.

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

## Verified working

`ns build android --gradlePath "...\gradlew.bat"` completed a full debug build successfully (webpack bundle + Gradle + AAR builds for `@nativescript/core`), confirming JDK, Android SDK, and NativeScript are all correctly wired together on this machine.
