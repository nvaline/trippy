import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';
import { Experience, ExperienceMember } from '../dashboard/experience';

const SIGNED_URL_TTL_SECONDS = 60 * 60;

interface PhotoDetail {
  id: string;
  url: string;
  caption: string | null;
  storagePath: string;
  uploadedBy: string;
}

interface PhotoComment {
  id: string;
  author: ExperienceMember;
  body: string;
  createdAt: Date;
}

@Component({
  selector: 'app-photo-detail',
  templateUrl: './photo-detail.component.html',
  imports: [RouterLink, FormsModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhotoDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);

  private readonly experienceId = this.route.snapshot.paramMap.get('id')!;
  private readonly photoId = this.route.snapshot.paramMap.get('photoId')!;

  protected readonly experience: Experience | undefined = this.experienceService.getById(this.experienceId);

  protected readonly loading = signal(true);
  protected readonly photo = signal<PhotoDetail | null>(null);
  protected readonly comments = signal<PhotoComment[]>([]);

  protected readonly downloadLoading = signal(false);
  protected readonly photoDownloadError = signal<string | null>(null);

  protected readonly confirmingPhotoDelete = signal(false);
  protected readonly deletingPhoto = signal(false);
  protected readonly deletePhotoError = signal<string | null>(null);

  protected readonly commentError = signal<string | null>(null);
  protected draft: string | null = '';

  async ngOnInit(): Promise<void> {
    if (!this.experience) {
      this.loading.set(false);
      return;
    }

    await Promise.all([this.loadPhoto(), this.loadComments()]);
    this.loading.set(false);
  }

  private async loadPhoto(): Promise<void> {
    // Filter by experience_id too (not just id): a user who's a member of
    // multiple experiences could otherwise load a photo whose real
    // experience doesn't match the route's :id, which would let a later
    // comment insert carry a mismatched experience_id/media_id pair.
    const { data, error } = await this.supabase.client
      .from('media')
      .select('id, storage_path, caption, uploaded_by')
      .eq('id', this.photoId)
      .eq('experience_id', this.experienceId)
      .single();

    if (error || !data) {
      this.photo.set(null);
      return;
    }

    const { data: signed, error: signError } = await this.supabase.client.storage
      .from('media')
      .createSignedUrl(data.storage_path, SIGNED_URL_TTL_SECONDS);

    if (signError || !signed) {
      this.photo.set(null);
      return;
    }

    this.photo.set({
      id: data.id,
      url: signed.signedUrl,
      caption: data.caption,
      storagePath: data.storage_path,
      uploadedBy: data.uploaded_by,
    });
  }

  private resolveAuthor(authorId: string): ExperienceMember {
    return (
      this.experience?.members.find((m) => m.id === authorId) ?? {
        id: authorId,
        initials: '?',
        color: 'bg-gray-400',
      }
    );
  }

  private async loadComments(): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('comments')
      .select('id, body, author_id, created_at')
      .eq('media_id', this.photoId)
      .order('created_at', { ascending: true });

    if (error || !data) {
      return;
    }

    this.comments.set(
      data.map((row) => ({
        id: row.id,
        author: this.resolveAuthor(row.author_id),
        body: row.body,
        createdAt: new Date(row.created_at),
      })),
    );
  }

  canDeletePhoto(): boolean {
    const photo = this.photo();
    return !!photo && photo.uploadedBy === this.authService.userId();
  }

  async downloadPhoto(): Promise<void> {
    const photo = this.photo();
    if (!photo || this.downloadLoading()) {
      return;
    }

    this.downloadLoading.set(true);
    this.photoDownloadError.set(null);

    const { data, error } = await this.supabase.client.storage
      .from('media')
      .createSignedUrl(photo.storagePath, SIGNED_URL_TTL_SECONDS, { download: true });

    this.downloadLoading.set(false);

    if (error || !data) {
      this.photoDownloadError.set("Couldn't prepare the download. Try again.");
      return;
    }

    const link = document.createElement('a');
    link.href = data.signedUrl;
    link.click();
  }

  async deletePhoto(): Promise<void> {
    const photo = this.photo();
    if (!photo || !this.canDeletePhoto() || this.deletingPhoto()) {
      return;
    }

    this.deletingPhoto.set(true);
    this.deletePhotoError.set(null);

    try {
      // Storage object first, then the media row — same ordering as the
      // removed store method, for the same RLS-subquery reason.
      const { error: storageError } = await this.supabase.client.storage.from('media').remove([photo.storagePath]);
      if (storageError) {
        throw storageError;
      }

      const { error: dbError } = await this.supabase.client.from('media').delete().eq('id', photo.id);
      if (dbError) {
        throw dbError;
      }

      await this.router.navigate(['/experiences', this.experienceId, 'timeline']);
    } catch {
      this.deletePhotoError.set("Couldn't delete this photo. Try again.");
      this.deletingPhoto.set(false);
      this.confirmingPhotoDelete.set(false);
    }
  }

  async addComment(): Promise<void> {
    const text = (this.draft ?? '').trim();
    this.draft = '';
    if (!text) {
      return;
    }

    const posted = await this.postComment(text);
    if (!posted) {
      this.draft = text;
    }
  }

  private async postComment(text: string): Promise<boolean> {
    const userId = this.authService.userId();
    if (!userId) {
      return false;
    }

    this.commentError.set(null);
    const { error } = await this.supabase.client.from('comments').insert({
      experience_id: this.experienceId,
      media_id: this.photoId,
      author_id: userId,
      body: text,
    });

    if (error) {
      this.commentError.set("Couldn't post your comment. Try again.");
      return false;
    }

    await this.loadComments();
    return true;
  }
}
