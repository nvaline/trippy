import { Injectable, computed, inject, signal } from '@angular/core';
import type { Session } from '@supabase/supabase-js';
import { safeReturnUrl } from '../auth/return-url';
import { SupabaseService } from './supabase.service';
import type { ThemePreference } from './theme.service';

export interface Profile {
  id: string;
  display_name: string;
  avatar_url: string | null;
  venmo_handle: string | null;
  cashapp_handle: string | null;
  paypal_handle: string | null;
  theme_preference: ThemePreference;
}

export interface ProfileUpdate {
  display_name: string;
  venmo_handle: string | null;
  cashapp_handle: string | null;
  paypal_handle: string | null;
}

const PROFILE_SELECT =
  'id, display_name, avatar_url, venmo_handle, cashapp_handle, paypal_handle, theme_preference';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SupabaseService);

  private readonly _session = signal<Session | null>(null);
  readonly session = this._session.asReadonly();
  readonly userId = computed(() => this._session()?.user.id ?? null);

  private readonly _profile = signal<Profile | null>(null);
  readonly profile = this._profile.asReadonly();

  readonly ready: Promise<void>;

  constructor() {
    this.ready = this.supabase.client.auth.getSession().then(({ data }) => {
      this._session.set(data.session);
      return this.loadProfile(data.session);
    });

    this.supabase.client.auth.onAuthStateChange((_event, session) => {
      this._session.set(session);
      this.loadProfile(session);
    });
  }

  private async loadProfile(session: Session | null): Promise<void> {
    if (!session) {
      this._profile.set(null);
      return;
    }

    const { data } = await this.supabase.client
      .from('profiles')
      .select(PROFILE_SELECT)
      .eq('id', session.user.id)
      .single();

    this._profile.set(data);
  }

  async updateProfile(patch: ProfileUpdate): Promise<void> {
    const userId = this.userId();
    if (!userId) {
      throw new Error('Not signed in');
    }

    const { data, error } = await this.supabase.client
      .from('profiles')
      .update(patch)
      .eq('id', userId)
      .select(PROFILE_SELECT)
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to update profile');
    }

    this._profile.set(data);
  }

  async uploadAvatar(file: File): Promise<void> {
    const userId = this.userId();
    if (!userId) {
      throw new Error('Not signed in');
    }
    if (!file.type.startsWith('image/')) {
      throw new Error('Please choose an image file.');
    }
    if (file.size > MAX_AVATAR_BYTES) {
      throw new Error('Image is too large (max 5MB).');
    }

    const path = `${userId}/avatar`;
    const { error: uploadError } = await this.supabase.client.storage
      .from('avatars')
      .upload(path, file, { upsert: true, contentType: file.type });

    if (uploadError) {
      throw uploadError;
    }

    const {
      data: { publicUrl },
    } = this.supabase.client.storage.from('avatars').getPublicUrl(path);
    // Cache-bust: the path is stable across re-uploads, so without this the
    // browser (or a CDN) may keep serving the previous image.
    const avatarUrl = `${publicUrl}?t=${Date.now()}`;

    const { data, error } = await this.supabase.client
      .from('profiles')
      .update({ avatar_url: avatarUrl })
      .eq('id', userId)
      .select(PROFILE_SELECT)
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to save avatar');
    }

    this._profile.set(data);
  }

  async updateThemePreference(preference: ThemePreference): Promise<void> {
    const userId = this.userId();
    if (!userId) {
      return;
    }

    const { data, error } = await this.supabase.client
      .from('profiles')
      .update({ theme_preference: preference })
      .eq('id', userId)
      .select(PROFILE_SELECT)
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to save theme preference');
    }

    this._profile.set(data);
  }

  /**
   * `redirectPath` decides where the emailed link lands, which is where the
   * user's auth token is delivered — so it is never concatenated onto the
   * origin. `https://host` + `@attacker.example` parses as host
   * attacker.example, and the path originates in a query parameter anyone can
   * put in front of a victim.
   *
   * Two layers: safeReturnUrl rejects the hostile shapes, and URL resolution
   * against a base can't escape the origin for anything that survives it. The
   * check lives here as well as at the call site so a future caller passing an
   * unchecked path is still safe.
   */
  async signInWithMagicLink(email: string, redirectPath = '/dashboard'): Promise<void> {
    const emailRedirectTo = new URL(safeReturnUrl(redirectPath), window.location.origin).toString();

    const { error } = await this.supabase.client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo },
    });

    if (error) {
      throw error;
    }
  }

  async signOut(): Promise<void> {
    await this.supabase.client.auth.signOut();
  }
}
