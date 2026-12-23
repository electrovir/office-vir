// cspell:words segoe
import {css} from 'element-vir';
import {ViraIcon, viraTheme} from 'vira';

/** The colors and sizes are Euro-Office's light and dark theme values. */
export const officeStyles = css`
    :host {
        --button-hover: #eaeaea;
        --button-pressed: #e1e1e1;
        --icon-color: #165bc4;
        --accent: #446995;
        --title-bar: #446995;
        --panel: white;
        --divider: #eaeaea;
        padding-bottom: 10px;
        border-top: 6px solid var(--title-bar);
        background-color: #f3f3f3;
        color: rgb(0 0 0 / 80%);
        font:
            13px 'Segoe UI',
            Arial,
            Helvetica,
            'Helvetica Neue',
            sans-serif;
    }

    .top,
    nav,
    .ribbon {
        display: flex;
        align-items: center;
    }

    .top,
    nav {
        height: 28px;
    }

    nav {
        padding: 0 20px 6px;
        box-sizing: border-box;
        gap: 4px;

        & button {
            position: relative;
            width: auto;
            padding: 0 10px;
            gap: 6px;

            &[aria-current='true']::after {
                content: '';
                position: absolute;
                inset: auto 5px -1px;
                height: 3px;
                background: var(--accent);
                border-radius: 2px;
            }
        }
    }

    .ribbon {
        margin: 0 10px;
        padding: 12px 10px;
        gap: 10px;
        overflow-x: auto;
        background-color: var(--panel);
        border-radius: 8px;
        box-shadow: 0 1px 3px rgb(0 0 0 / 16%);

        & button {
            width: auto;
            gap: 6px;
            padding: 0 6px;
            white-space: nowrap;
        }
    }

    @media (prefers-color-scheme: dark) {
        :host {
            --button-hover: #585858;
            --button-pressed: #686868;
            --icon-color: white;
            --accent: #528fe8;
            --panel: #404040;
            --divider: #585858;
            background-color: #222222;
            color: #f3f3f3;
        }
    }

    .actions,
    .users {
        display: flex;
        align-items: center;
        flex-grow: 1;
        flex-basis: 0;
        box-sizing: border-box;
    }

    .actions {
        gap: 12px;
    }

    :where(.top, nav, .ribbon) button {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        padding: 0;
        border: none;
        border-radius: 4px;
        background: none;
        color: inherit;
        font: inherit;
        cursor: pointer;
        flex-shrink: 0;

        &:disabled {
            opacity: 0.35;
            cursor: default;
        }

        &:hover:enabled {
            background-color: var(--button-hover);
        }

        &[aria-pressed='true'] {
            background-color: var(--button-pressed);
        }

        & ${ViraIcon} {
            width: 16px;
            height: 16px;
        }
    }

    .title {
        overflow: hidden;
        padding: 1px 8px;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .users {
        justify-content: flex-end;
        gap: 4px;
        & .user:last-child {
            margin-right: 14px;
        }
    }

    .user:only-of-type {
        background-color: light-dark(#444, #eaeaea);
        color: light-dark(white, #222);
        color-scheme: light dark;
    }

    .user {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        color: white;
        background-color: var(--user-color);
        font-size: 10px;
    }
`;

/** The look of a card on the page's background, for use inside a rule. */
export const panelStyles = css`
    background-color: light-dark(white, #303030);
    color-scheme: light dark;
    border-radius: 8px;
    box-shadow: 0 1px 3px rgb(0 0 0 / 16%);
`;

/** Lays out what a `ViraModal` holds. */
export const dialogStyles = css`
    .dialog-body {
        display: flex;
        flex-direction: column;
        gap: 16px;
        min-width: 300px;
    }

    .dialog-buttons {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
    }
`;

/** Styles the message about what went wrong. */
export const errorStyles = css`
    .error {
        padding: 8px 16px;
        border-radius: 8px;
        background-color: ${viraTheme.colors['vira-red-on-self-small-body'].background.value};
        color: ${viraTheme.colors['vira-red-on-self-small-body'].foreground.value};
    }
`;

/** Lays out a `dl` as a column of labels beside a column of their values. */
export const definitionListStyles = css`
    dl {
        display: grid;
        grid-template-columns: max-content 1fr;
        gap: 16px 32px;
        margin: 0;
    }

    dt {
        opacity: 0.7;
    }

    dd {
        margin: 0;
    }
`;
