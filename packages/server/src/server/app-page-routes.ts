import {type SelectFrom} from '@augment-vir/common';
import {appPageTitles} from '../app-pages.js';
import {
    type AccessGrant,
    type AppPageRoute,
    AppRoute,
    RouteAccess,
    type RouteContext,
    type RouteDefinition,
    settingsPageAccess,
} from './app-route.js';
import {appPageStyle, escapeHtml, sendHtml} from './html.js';

/** The app script picks which page to show from the path. */
function sendAppPage({
    response,
    page,
    userName,
    userRole,
}: Readonly<
    SelectFrom<RouteContext, {response: true}> &
        AccessGrant[RouteAccess.Session] & {page: AppPageRoute}
>) {
    sendHtml(response, {
        title: appPageTitles[page],
        head: [
            appPageStyle,
            `<script type="module" src="${AppRoute.AppScript}"></script>`,
        ].join(''),
        body: `<div id="app" data-user="${escapeHtml(userName)}" data-role="${escapeHtml(userRole)}"></div>`,
    });
}

function defineAppPageRoute<const Access extends RouteAccess.Session | RouteAccess.Admin>(
    page: AppPageRoute,
    access: Access,
) {
    return {
        access,
        handle(context: Readonly<RouteContext & AccessGrant[Access]>) {
            sendAppPage({
                ...context,
                page,
            });
        },
    };
}

/** The pages of the browser app, each served at its own path so that it can be loaded directly. */
export const appPageRoutes = {
    [AppRoute.List]: defineAppPageRoute(AppRoute.List, RouteAccess.Session),
    [AppRoute.Settings]: defineAppPageRoute(
        AppRoute.Settings,
        settingsPageAccess[AppRoute.Settings],
    ),
    [AppRoute.SettingsGeneral]: defineAppPageRoute(
        AppRoute.SettingsGeneral,
        settingsPageAccess[AppRoute.SettingsGeneral],
    ),
    [AppRoute.SettingsUsers]: defineAppPageRoute(
        AppRoute.SettingsUsers,
        settingsPageAccess[AppRoute.SettingsUsers],
    ),
} as const satisfies Record<AppPageRoute, RouteDefinition>;
