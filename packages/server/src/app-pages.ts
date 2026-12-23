import {type AppPageRoute, AppRoute} from './server/app-route.js';

/** The browser tab's title on each page that the app script renders. */
export const appPageTitles: Readonly<Record<AppPageRoute, string>> = {
    [AppRoute.List]: 'office-vir',
    [AppRoute.Settings]: 'Settings',
    [AppRoute.SettingsGeneral]: 'Settings',
    [AppRoute.SettingsUsers]: 'Settings',
};
