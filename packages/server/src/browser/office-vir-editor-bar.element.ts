import {getEnumValues} from '@augment-vir/common';
import {
    css,
    defineElement,
    defineElementEvent,
    html,
    listen,
    nothing,
    unsafeCSS,
    type HtmlInterpolation,
} from 'element-vir';
import {
    LucideCodeIcon,
    LucideDownloadIcon,
    LucideEyeIcon,
    LucideFileDownIcon,
    LucideImageIcon,
    LucideLinkIcon,
    LucideListChecksIcon,
    LucideListIcon,
    LucideListOrderedIcon,
    LucideQuoteIcon,
    LucideRedo2Icon,
    LucideStrikethroughIcon,
    LucideUndo2Icon,
    tooltip,
    ViraIcon,
    ViraThemeClient,
    type ViraIconSvg,
} from 'vira';
import {AppRoute} from '../server/app-route.js';
import {officeStyles} from './office-styles.js';
import {OfficeVirUserMenu} from './office-vir-user-menu.element.js';

/** A cursor color per user that stays the same on every screen. */
export function pickUserColor(userName: string) {
    const hue = ((userName.codePointAt(0) || 0) * 53 + userName.length * 97) % 360;
    return {
        color: `hsl(${hue} 70% 40%)`,
        colorLight: `hsl(${hue} 70% 40% / 25%)`,
    };
}

enum RibbonTab {
    File = 'File',
    Home = 'Home',
    Insert = 'Insert',
}

/**
 * The markdown editor's top bar, styled like Euro-Office's title bar so markdown files feel like
 * the other editors: the type icon links back to the documents list, the file name sits in the
 * middle, and everyone editing shows on the right.
 */
export const OfficeVirEditorBar = defineElement<{
    fileName: string;
    /** The signed in user, who is also in `userNames`. */
    userName: string;
    userNames: ReadonlyArray<string>;
    isPreviewOpen: boolean;
    canUndo: boolean;
    canRedo: boolean;
    /** Hides everything that changes the document. */
    isReadOnly: boolean;
}>()({
    tagName: 'office-vir-editor-bar',
    events: {
        undo: defineElementEvent<void>(),
        redo: defineElementEvent<void>(),
        downloadMarkdown: defineElementEvent<void>(),
        format: defineElementEvent<
            {before: string; after: string} | {prefix: string; heading: boolean}
        >(),
        /** The user asked to insert an image from the documents folder. */
        pickImage: defineElementEvent<void>(),
        togglePreview: defineElementEvent<void>(),
        downloadPdf: defineElementEvent<void>(),
    },
    styles: css`
        ${officeStyles}

        :host {
            display: block;
            flex-shrink: 0;
        }

        .home {
            display: flex;
            padding: 4px 18px 4px 12px;
            color: var(--icon-color);

            & svg {
                width: 20px;
                height: 20px;
            }
        }

        .group {
            display: grid;
            align-items: center;
            grid-template-rows: 24px 24px;
            grid-auto-flow: column;
            gap: 12px 4px;
            padding-right: 10px;
            border-right: 1px solid var(--divider);

            & button {
                justify-content: flex-start;
            }
        }

        .styles {
            display: flex;

            & button {
                height: 46px;
                min-width: 110px;
                justify-content: flex-start;
                padding: 0 12px;
                background: white;
                border: 1px solid #ddd;
                border-radius: 0;
                color: black;
                font-size: 15px;

                &:hover:enabled,
                &:focus-visible {
                    outline: 2px solid #4575df;
                    outline-offset: -2px;
                }

                &:nth-child(2) {
                    font-size: 26px;
                    color: #2674bd;
                }

                &:nth-child(3) {
                    font-size: 21px;
                    color: #2674bd;
                }
            }
        }
    `,
    state() {
        return {
            tab: RibbonTab.Home,
            themeClient: undefined satisfies ViraThemeClient | undefined as
                | ViraThemeClient
                | undefined,
        };
    },
    init({updateState}) {
        updateState({
            /** Keeps the Vira colors of the editor below the bar in the system's light or dark mode. */
            themeClient: new ViraThemeClient(),
        });
    },
    cleanup({state}) {
        state.themeClient?.destroy();
    },
    render({inputs, dispatch, events, state, updateState}) {
        function iconButton(label: string, icon: ViraIconSvg, activate: (() => void) | undefined) {
            return html`
                <button
                    aria-label=${label}
                    ?disabled=${!activate}
                    ${tooltip(label)}
                    ${activate ? listen('click', activate) : nothing}
                >
                    <${ViraIcon.assign({
                        icon,
                    })}></${ViraIcon}>
                </button>
            `;
        }

        function labeledButton({
            label,
            icon,
            activate,
            testId,
        }: Readonly<{
            label: string;
            icon: ViraIconSvg;
            activate: () => void;
            testId?: string | undefined;
        }>) {
            return html`
                <button data-test-id=${testId || nothing} ${listen('click', activate)}>
                    <${ViraIcon.assign({
                        icon,
                    })}></${ViraIcon}>
                    ${label}
                </button>
            `;
        }

        function wrap(before: string, after = before) {
            dispatch(
                new events.format({
                    detail: {
                        before,
                        after,
                    },
                }),
            );
        }

        function prefix(marker: string, heading = false) {
            dispatch(
                new events.format({
                    detail: {
                        prefix: marker,
                        heading,
                    },
                }),
            );
        }

        function dispatchVoid(eventName: Exclude<keyof typeof events, 'format'>) {
            return dispatch(
                new events[eventName]({
                    detail: undefined,
                }),
            );
        }

        const downloads = html`
            <div class="group">
                ${labeledButton({
                    label: 'Download Markdown',
                    icon: LucideDownloadIcon,
                    activate() {
                        dispatchVoid('downloadMarkdown');
                    },
                })}
                ${labeledButton({
                    label: 'Download as PDF',
                    icon: LucideFileDownIcon,
                    activate() {
                        dispatchVoid('downloadPdf');
                    },
                })}
            </div>
        `;
        const linksAndImages = html`
            <div class="group">
                ${labeledButton({
                    label: 'Link',
                    icon: LucideLinkIcon,
                    activate() {
                        wrap('[', '](url)');
                    },
                })}
                ${labeledButton({
                    label: 'Image',
                    icon: LucideImageIcon,
                    activate() {
                        dispatchVoid('pickImage');
                    },
                    testId: 'insert-image',
                })}
                ${labeledButton({
                    label: 'Image from the web',
                    icon: LucideImageIcon,
                    activate() {
                        wrap('![', '](url)');
                    },
                })}
            </div>
        `;
        const panels = {
            [RibbonTab.File]: {
                changesDocument: false,
                content: downloads,
            },
            [RibbonTab.Home]: {
                changesDocument: true,
                content: html`
                    <div class="group">
                        <button
                            aria-label="Bold"
                            ${tooltip('Bold')}
                            ${listen('click', () => wrap('**'))}
                        >
                            <b>B</b>
                        </button>
                        <button
                            aria-label="Italic"
                            ${tooltip('Italic')}
                            ${listen('click', () => wrap('*'))}
                        >
                            <i>I</i>
                        </button>
                        ${iconButton('Strikethrough', LucideStrikethroughIcon, () => wrap('~~'))}
                        ${iconButton('Inline code', LucideCodeIcon, () => wrap('`'))}
                    </div>
                    <div class="group">
                        ${iconButton('Bulleted list', LucideListIcon, () => prefix('- '))}
                        ${iconButton('Numbered list', LucideListOrderedIcon, () => prefix('1. '))}
                        ${iconButton('Task list', LucideListChecksIcon, () => prefix('- [ ] '))}
                        ${iconButton('Quote', LucideQuoteIcon, () => prefix('> '))}
                    </div>
                    ${linksAndImages}
                    <div class="styles">
                        <button ${listen('click', () => prefix('', true))}>Normal</button>
                        <button ${listen('click', () => prefix('# ', true))}>Heading 1</button>
                        <button ${listen('click', () => prefix('## ', true))}>Heading 2</button>
                    </div>
                `,
            },
            [RibbonTab.Insert]: {
                changesDocument: true,
                content: html`
                    ${linksAndImages}
                    <div class="group">
                        <button ${listen('click', () => wrap('\n\n```\n', '\n```\n\n'))}>
                            Code block
                        </button>
                        <button ${listen('click', () => wrap('\n\n---\n\n', ''))}>
                            Horizontal rule
                        </button>
                    </div>
                `,
            },
        } satisfies Record<RibbonTab, {changesDocument: boolean; content: HtmlInterpolation}>;
        const shownTabs = getEnumValues(RibbonTab).filter((tab) => {
            return !inputs.isReadOnly || !panels[tab].changesDocument;
        });
        const openTab = shownTabs.includes(state.tab) ? state.tab : shownTabs[0];

        return html`
            <div class="top">
                <div class="actions">
                    <a
                        class="home"
                        href=${AppRoute.List}
                        aria-label="Documents"
                        ${tooltip('Documents')}
                    >
                        <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd">
                            <path
                                d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zM13 9V3.5L18.5 9H13zM7 18v-6h1.6l1.15 2 1.15-2h1.6v6H11v-3.4l-1.25 2-1.25-2V18H7zm7.8-6h1.4v3.3h1.4L15.5 18l-2.1-2.7h1.4V12z"
                            />
                        </svg>
                    </a>
                    ${iconButton('Download Markdown', LucideDownloadIcon, () => {
                        return dispatchVoid('downloadMarkdown');
                    })}
                    <button
                        data-test-id="pdf"
                        aria-label="Download as PDF"
                        ${tooltip('Download as PDF')}
                        ${listen('click', () => dispatchVoid('downloadPdf'))}
                    >
                        <${ViraIcon.assign({
                            icon: LucideFileDownIcon,
                        })}></${ViraIcon}>
                    </button>
                    ${iconButton(
                        'Undo',
                        LucideUndo2Icon,
                        inputs.canUndo
                            ? () => {
                                  dispatchVoid('undo');
                              }
                            : undefined,
                    )}
                    ${iconButton(
                        'Redo',
                        LucideRedo2Icon,
                        inputs.canRedo
                            ? () => {
                                  dispatchVoid('redo');
                              }
                            : undefined,
                    )}
                </div>
                <span class="title">${inputs.fileName}</span>
                ${inputs.isReadOnly
                    ? html`
                          <span
                              data-test-id="view-only"
                              ${tooltip('You can only edit files that you own.')}
                          >
                              View only
                          </span>
                      `
                    : nothing}
                <div class="users">
                    ${inputs.userNames.map((userName) => {
                        if (userName === inputs.userName) {
                            return html`
                                <${OfficeVirUserMenu.assign({
                                    userName,
                                    color:
                                        inputs.userNames.length > 1
                                            ? pickUserColor(userName).color
                                            : undefined,
                                })}></${OfficeVirUserMenu}>
                            `;
                        }
                        return html`
                            <span
                                class="user"
                                style=${css`
                                    --user-color: ${unsafeCSS(pickUserColor(userName).color)};
                                `}
                                ${tooltip(userName)}
                            >
                                ${userName.slice(0, 1).toUpperCase()}
                            </span>
                        `;
                    })}
                </div>
            </div>
            <nav>
                ${shownTabs.map((tab) => {
                    return html`
                        <button
                            aria-current=${tab === openTab}
                            ${listen('click', () => {
                                return updateState({
                                    tab,
                                });
                            })}
                        >
                            ${tab}
                        </button>
                    `;
                })}
                <div
                    style=${css`
                        flex-grow: 1;
                    `}
                ></div>
                <button
                    aria-pressed=${inputs.isPreviewOpen}
                    data-test-id="preview"
                    ${listen('click', () => {
                        return dispatchVoid('togglePreview');
                    })}
                >
                    <${ViraIcon.assign({
                        icon: LucideEyeIcon,
                    })}></${ViraIcon}>
                    Preview
                </button>
            </nav>
            <div class="ribbon">${openTab ? panels[openTab].content : nothing}</div>
        `;
    },
});
