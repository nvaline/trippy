import { Injectable, computed, inject, signal } from '@angular/core';
import type { Session } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';

export interface Profile {
  id: string;
  display_name: string;
  avatar_url: string | null;
}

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
      .select('id, display_name, avatar_url')
      .eq('id', session.user.id)
      .single();

    this._profile.set(data);
  }

  async signInWithMagicLink(email: string, redirectPath = '/dashboard'): Promise<void> {
    const { error } = await this.supabase.client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}${redirectPath}` },
    });

    if (error) {
      throw error;
    }
  }

  async signOut(): Promise<void> {
    await this.supabase.client.auth.signOut();
  }
}
