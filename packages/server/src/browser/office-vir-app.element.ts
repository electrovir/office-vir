import {check} from '@augment-vir/assert';
import {css, defineElement, html, listen} from 'element-vir';
import {ViraThemeClient} from 'vira';
import {appPageTitles} from '../app-pages.js';
import {
    type AccessGrant,
    type AppPageRoute,
    AppRoute,
    type RouteAccess,
} from '../server/app-route.js';
import {createAppRouter} from './app-router.js';
import {OfficeVirHome} from './office-vir-home.element.js';
import {
    canOpenSettingsPage,
    OfficeVirSettings,
    settingsPages,
} from './office-vir-settings.element.js';

/** The app page that a click on `event`'s link should go to, if it is a link to one. */
function findLinkedPage(event: Readonly<MouseEvent>) {
    const link = event.composedPath().find((target) => target instanceof HTMLAnchorElement);
    return link &&
        !link.target &&
        link.origin === globalThis.location.origin &&
        check.isKeyOf(link.pathname, appPageTitles)
        ? link.pathname
        : undefined;
}

/**
 * The documents and settings pages. Links between them, anywhere inside of it, change the page
 * without reloading.
 */
export const OfficeVirApp = defineElement<Readonly<AccessGrant[RouteAccess.Session]>>()({
    tagName: 'office-vir-app',
    styles: css`
        :host {
            display: block;
        }
    `,
    state() {
        return {
            page: AppRoute.List satisfies AppPageRoute as AppPageRoute,
            folder: '',
            router: undefined satisfies ReturnType<typeof createAppRouter> | undefined as
                | ReturnType<typeof createAppRouter>
                | undefined,
            themeClient: undefined satisfies ViraThemeClient | undefined as
                | ViraThemeClient
                | undefined,
        };
    },
    init({inputs, updateState}) {
        updateState({
            router: createAppRouter({
                isPageShown(page) {
                    return (
                        !check.isKeyOf(page, settingsPages) ||
                        canOpenSettingsPage(page, inputs.userRole)
                    );
                },
                onRouteChange({page, folder}) {
                    globalThis.document.title = appPageTitles[page];
                    updateState({
                        page,
                        folder,
                    });
                },
            }),
            /** Follows the system's light or dark setting. */
            themeClient: new ViraThemeClient(),
        });
    },
    cleanup({state}) {
        state.router?.destroy();
        state.themeClient?.destroy();
    },
    render({inputs, state}) {
        return html`
            <div
                ${listen('click', (event) => {
                    const page = findLinkedPage(event);
                    if (page) {
                        state.router?.followLink(event, page);
                    }
                })}
            >
                ${state.page === AppRoute.List
                    ? html`
                          <${OfficeVirHome.assign({
                              userName: inputs.userName,
                              folder: state.folder,
                          })}
                              ${listen(OfficeVirHome.events.folderChange, (event) => {
                                  state.router?.goToFolder(event.detail);
                              })}
                          ></${OfficeVirHome}>
                      `
                    : html`
                          <${OfficeVirSettings.assign({
                              ...inputs,
                              openPage: state.page,
                          })}></${OfficeVirSettings}>
                      `}
            </div>
        `;
    },
});
