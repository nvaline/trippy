import { inject } from '@angular/core';
import { ResolveFn } from '@angular/router';
import { ExperienceService } from '../../dashboard/experience.service';

/**
 * Holds route activation until ExperienceService's initial fetch has settled.
 *
 * ExperienceDetailStore and PhotoDetailComponent both look an experience up by
 * id with the synchronous ExperienceService.getById(), which reads an in-memory
 * cache the service fills asynchronously. Without this resolver, a cold load of
 * /experiences/:id (refresh, bookmark, shared link) constructs the store in the
 * same tick the fetch is dispatched, gets undefined, and renders "Experience
 * not found" permanently — only in-app navigation from an already-populated
 * dashboard worked.
 *
 * Awaiting the first load here is cheap: the promise is created once at service
 * construction, so every later navigation awaits an already-settled promise.
 */
export const experiencesLoaded: ResolveFn<void> = () => inject(ExperienceService).ready;
