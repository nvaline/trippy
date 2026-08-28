import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './auth/auth.guard';
import { loginTitle } from './auth/login-title';
import { joinTitle } from './join/join-title';
import { experiencesLoaded } from './experiences/shell/experiences-loaded.resolver';

// Every top-level route is lazy. Eagerly importing them put all seven page
// components — and, via MapComponent, the whole of Leaflet — into the initial
// bundle, so the login screen paid for the map. The experience tabs were
// already lazy and are the pattern the rest now follows.
export const routes: Routes = [
  {
    path: '',
    title: 'trippy',
    canActivate: [guestGuard],
    loadComponent: () => import('./welcome/welcome.component').then((m) => m.WelcomeComponent),
  },
  {
    path: 'login',
    // Resolved, not static: an invitee's tab said "Sign in" while the page said
    // "You're invited" (F-245).
    title: loginTitle,
    canActivate: [guestGuard],
    loadComponent: () => import('./auth/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'signup',
    title: 'Create account · trippy',
    canActivate: [guestGuard],
    loadComponent: () => import('./auth/signup.component').then((m) => m.SignupComponent),
  },
  {
    path: 'forgot-password',
    title: 'Reset password · trippy',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./auth/forgot-password.component').then((m) => m.ForgotPasswordComponent),
  },
  {
    // Deliberately unguarded. authGuard offered the form to any live session
    // and never read the error fragment (it only checks on its deny branch),
    // so an expired link plus someone else's session re-passworded the wrong
    // account (F-130). The component decides between error, form and
    // instructions instead.
    path: 'reset-password',
    title: 'New password · trippy',
    loadComponent: () =>
      import('./auth/reset-password.component').then((m) => m.ResetPasswordComponent),
  },
  {
    // Where an emailed link lands since 2026-08-27: the Confirm-signup
    // template links here with a `token_hash` instead of to GoTrue's `/verify`
    // on supabase.co, so the link's domain matches the sender's and a mail
    // scanner's GET consumes nothing (see AuthService.verifyEmailLink).
    //
    // Deliberately unguarded, for reset-password's reason: a guard
    // short-circuits on a live session, and the component owns the decision
    // between verifying, failed and "open your link". `scripts/invite-route.test.mjs`
    // fails if a guard appears here.
    path: 'auth/confirm',
    title: 'Confirming your email · trippy',
    loadComponent: () =>
      import('./auth/confirm-email.component').then((m) => m.ConfirmEmailComponent),
  },
  {
    // Demo mode (2026-08-27): signs the visitor in as the shared read-only
    // account. Unguarded for /auth/confirm's reason — the component decides
    // between starting, "you're already signed in", and failed — and because
    // a real session must never be replaced silently.
    path: 'demo',
    title: 'Demo · trippy',
    loadComponent: () => import('./demo/demo-start.component').then((m) => m.DemoStartComponent),
  },
  {
    path: 'dashboard',
    title: 'Your experiences · trippy',
    canActivate: [authGuard],
    loadComponent: () => import('./dashboard/dashboard.component').then((m) => m.DashboardComponent),
  },
  {
    path: 'profile',
    title: 'Profile · trippy',
    canActivate: [authGuard],
    loadComponent: () => import('./profile/profile.component').then((m) => m.ProfileComponent),
  },
  {
    // DELIBERATELY UNGUARDED (F-245). With authGuard here every stranger a
    // share link delivered was rewritten to /login before JoinComponent
    // rendered a character — so the app's only growth loop asked people to
    // sign in to an account they did not have, without ever saying what they
    // had been invited to. The component branches on the session instead, and
    // previews the invitation through an anon-executable RPC.
    //
    // `scripts/invite-route.test.mjs` fails if a guard comes back.
    path: 'join/:token',
    title: joinTitle,
    loadComponent: () => import('./join/join.component').then((m) => m.JoinComponent),
  },
  {
    path: 'experiences/new',
    title: 'New experience · trippy',
    canActivate: [authGuard],
    loadComponent: () => import('./experiences/new/new-experience.component').then((m) => m.NewExperienceComponent),
  },
  {
    path: 'experiences/:id/photos/:photoId',
    title: 'Photo · trippy',
    canActivate: [authGuard],
    resolve: { experiencesLoaded },
    loadComponent: () => import('./experiences/photo/photo-detail.component').then((m) => m.PhotoDetailComponent),
  },
  {
    path: 'experiences/:id',
    canActivate: [authGuard],
    resolve: { experiencesLoaded },
    loadComponent: () => import('./experiences/shell/experience-detail.component').then((m) => m.ExperienceDetailComponent),
    children: [
      { path: '', redirectTo: 'timeline', pathMatch: 'full' },
      {
        path: 'chat',
        title: 'Chat · trippy',
        loadComponent: () => import('./experiences/chat/chat-tab.component').then((m) => m.ChatTabComponent),
      },
      {
        path: 'timeline',
        title: 'Timeline · trippy',
        loadComponent: () =>
          import('./experiences/timeline/timeline-tab.component').then((m) => m.TimelineTabComponent),
      },
      {
        path: 'itinerary',
        title: 'Itinerary · trippy',
        loadComponent: () =>
          import('./experiences/itinerary/itinerary-tab.component').then((m) => m.ItineraryTabComponent),
      },
      {
        path: 'ideas',
        title: 'Ideas · trippy',
        loadComponent: () => import('./experiences/ideas/ideas-tab.component').then((m) => m.IdeasTabComponent),
      },
      {
        path: 'expenses',
        title: 'Expenses · trippy',
        loadComponent: () =>
          import('./experiences/expenses/expenses-tab.component').then((m) => m.ExpensesTabComponent),
      },
      {
        path: 'shopping',
        title: 'Shopping · trippy',
        loadComponent: () =>
          import('./experiences/shopping/shopping-tab.component').then((m) => m.ShoppingTabComponent),
      },
      {
        path: 'getting-there',
        title: 'Getting there · trippy',
        loadComponent: () =>
          import('./experiences/travel/getting-there-tab.component').then((m) => m.GettingThereTabComponent),
      },
    ],
  },
  {
    path: 'calendar',
    title: 'Calendar · trippy',
    canActivate: [authGuard],
    loadComponent: () => import('./calendar/calendar.component').then((m) => m.CalendarComponent),
  },
  {
    path: 'map',
    title: 'Map · trippy',
    canActivate: [authGuard],
    loadComponent: () => import('./map/map.component').then((m) => m.MapComponent),
  },
  {
    path: 'notifications',
    title: 'Activity · trippy',
    canActivate: [authGuard],
    loadComponent: () => import('./activity/activity.component').then((m) => m.ActivityComponent),
  },
  {
    path: 'friends',
    title: 'Friends · trippy',
    canActivate: [authGuard],
    loadComponent: () => import('./friends/friends.component').then((m) => m.FriendsComponent),
  },
  // Deliberately unguarded: the legal pages must be readable before signup
  // (the signup form links to them) and by third parties that require a
  // hosted policy (docs/auth-roadmap.md D2).
  {
    path: 'privacy',
    title: 'Privacy · trippy',
    loadComponent: () => import('./legal/privacy.component').then((m) => m.PrivacyComponent),
  },
  {
    path: 'terms',
    title: 'Terms · trippy',
    loadComponent: () => import('./legal/terms.component').then((m) => m.TermsComponent),
  },
  // Anything unmatched — a typo, a stale link, a host rewrite miss — used to
  // render an empty router-outlet: a blank page with no way out. Redirecting to
  // '' sends signed-in users on to the dashboard via guestGuard and everyone
  // else to the welcome screen.
  { path: '**', redirectTo: '' },
];
