import {assertWrap} from '@augment-vir/assert';
import {type PartialWithUndefined} from '@augment-vir/common';
import {css, defineElement, html, listen, nothing, unsafeCSS} from 'element-vir';
import {
    LucideLogOutIcon,
    LucideSettingsIcon,
    PopoverAnchor,
    tooltip,
    ViraMenuItem,
    ViraMenuTrigger,
} from 'vira';
import {AppRoute} from '../server/app-route.js';
import {userAvatarStyles} from './office-styles.js';

/** The signed in user's avatar, which opens a menu to their settings or to log out. */
export const OfficeVirUserMenu = defineElement<
    {
        userName: string;
    } & PartialWithUndefined<{
        /** The avatar's background. A neutral dark or light circle when omitted. */
        color: string;
        /**
         * Hides the avatar but keeps it clickable, for covering another app's avatar. Set
         * `--avatar-size` on this element to the covered avatar's width.
         */
        isInvisible: boolean;
    }>
>()({
    tagName: 'office-vir-user-menu',
    styles: css`
        ${userAvatarStyles}

        :host {
            display: block;
        }

        .user {
            cursor: pointer;
            background-color: var(--user-color, light-dark(#444, #eaeaea));
            color: var(--user-text-color, light-dark(white, #222));
            color-scheme: light dark;
        }

        .invisible {
            opacity: 0;
            width: var(--avatar-size);
            height: var(--avatar-size);
        }

        .menu-divider {
            margin: 4px 0;
            border-top: 1px solid light-dark(#eaeaea, #585858);
            color-scheme: light dark;
        }

        form {
            display: none;
        }
    `,
    render({inputs, host}) {
        return html`
            <${ViraMenuTrigger.assign({
                popoverAnchor: PopoverAnchor.Right,
            })}>
                <span
                    slot=${ViraMenuTrigger.slotNames['vira-menu-trigger-trigger']}
                    class="user ${inputs.isInvisible ? 'invisible' : ''}"
                    style=${inputs.color
                        ? css`
                              --user-color: ${unsafeCSS(inputs.color)};
                              --user-text-color: white;
                          `
                        : nothing}
                    data-test-id="account"
                    ${tooltip(inputs.userName)}
                >
                    ${inputs.userName.slice(0, 1).toUpperCase()}
                </span>
                <${ViraMenuItem.assign({
                    iconOverride: LucideSettingsIcon,
                })}
                    data-test-id="settings"
                    ${listen(ViraMenuItem.events.activate, () => {
                        assertWrap
                            .instanceOf(host.shadowRoot.querySelector('a'), HTMLAnchorElement)
                            .click();
                    })}
                >
                    Settings
                </${ViraMenuItem}>
                <div class="menu-divider"></div>
                <${ViraMenuItem.assign({
                    iconOverride: LucideLogOutIcon,
                })}
                    data-test-id="log-out"
                    ${listen(ViraMenuItem.events.activate, () => {
                        assertWrap
                            .instanceOf(host.shadowRoot.querySelector('form'), HTMLFormElement)
                            .requestSubmit();
                    })}
                >
                    Log out
                </${ViraMenuItem}>
            </${ViraMenuTrigger}>
            <a href=${AppRoute.Settings} hidden></a>
            <form method="post" action=${AppRoute.Logout}></form>
        `;
    },
});
