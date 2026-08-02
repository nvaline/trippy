import { Routes } from '@angular/router';
import { WelcomeComponent } from './welcome/welcome.component';
import { DashboardComponent } from './dashboard/dashboard.component';
import { NewExperienceComponent } from './experiences/new-experience.component';
import { ExperienceDetailComponent } from './experiences/experience-detail.component';
import { LoginComponent } from './auth/login.component';
import { authGuard, guestGuard } from './auth/auth.guard';
import { ProfileComponent } from './profile/profile.component';
import { JoinComponent } from './join/join.component';
import { PhotoDetailComponent } from './experiences/photo-detail.component';
import { FriendsComponent } from './friends/friends.component';
import { CalendarComponent } from './calendar/calendar.component';
import { MapComponent } from './map/map.component';
import { experiencesLoaded } from './experiences/experiences-loaded.resolver';

export const routes: Routes = [
  { path: '', component: WelcomeComponent, canActivate: [guestGuard] },
  { path: 'login', component: LoginComponent, canActivate: [guestGuard] },
  { path: 'dashboard', component: DashboardComponent, canActivate: [authGuard] },
  { path: 'profile', component: ProfileComponent, canActivate: [authGuard] },
  { path: 'join/:token', component: JoinComponent, canActivate: [authGuard] },
  { path: 'experiences/new', component: NewExperienceComponent, canActivate: [authGuard] },
  {
    path: 'experiences/:id/photos/:photoId',
    component: PhotoDetailComponent,
    canActivate: [authGuard],
    resolve: { experiencesLoaded },
  },
  {
    path: 'experiences/:id',
    component: ExperienceDetailComponent,
    canActivate: [authGuard],
    resolve: { experiencesLoaded },
    children: [
      { path: '', redirectTo: 'timeline', pathMatch: 'full' },
      {
        path: 'chat',
        loadComponent: () => import('./experiences/tabs/chat-tab.component').then((m) => m.ChatTabComponent),
      },
      {
        path: 'timeline',
        loadComponent: () =>
          import('./experiences/tabs/timeline-tab.component').then((m) => m.TimelineTabComponent),
      },
      {
        path: 'itinerary',
        loadComponent: () =>
          import('./experiences/tabs/itinerary-tab.component').then((m) => m.ItineraryTabComponent),
      },
      {
        path: 'ideas',
        loadComponent: () => import('./experiences/tabs/ideas-tab.component').then((m) => m.IdeasTabComponent),
      },
      {
        path: 'expenses',
        loadComponent: () =>
          import('./experiences/tabs/expenses-tab.component').then((m) => m.ExpensesTabComponent),
      },
    ],
  },
  { path: 'calendar', component: CalendarComponent, canActivate: [authGuard] },
  { path: 'map', component: MapComponent, canActivate: [authGuard] },
  { path: 'friends', component: FriendsComponent, canActivate: [authGuard] },
];
