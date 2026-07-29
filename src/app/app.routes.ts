import { Routes } from '@angular/router';
import { WelcomeComponent } from './welcome/welcome.component';
import { DashboardComponent } from './dashboard/dashboard.component';
import { ComingSoonComponent } from './coming-soon/coming-soon.component';
import { NewExperienceComponent } from './experiences/new-experience.component';
import { ExperienceDetailComponent } from './experiences/experience-detail.component';

export const routes: Routes = [
  { path: '', component: WelcomeComponent },
  { path: 'dashboard', component: DashboardComponent },
  { path: 'experiences/new', component: NewExperienceComponent },
  { path: 'experiences/:id', component: ExperienceDetailComponent },
  {
    path: 'calendar',
    component: ComingSoonComponent,
    data: {
      title: 'Calendar',
      description: 'See all your upcoming experiences laid out on a calendar.',
    },
  },
  {
    path: 'map',
    component: ComingSoonComponent,
    data: {
      title: 'Map',
      description: 'Discover public experiences happening around you, even ones you\'re not part of.',
    },
  },
  {
    path: 'friends',
    component: ComingSoonComponent,
    data: {
      title: 'Find Friends',
      description: 'Search for friends and invite them to your next experience.',
    },
  },
];
