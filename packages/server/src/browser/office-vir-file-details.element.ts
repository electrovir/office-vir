import {createFullDateInUserTimezone, formatPresets, toLocaleString} from 'date-vir';
import {css, defineElement, html, nothing} from 'element-vir';
import {buildDocumentPath} from '../document-path.js';
import {type Library} from '../library-api.js';
import {AppRoute} from '../server/app-route.js';
import {findImageContentType} from '../server/document-formats.js';
import {formatByteSize} from '../util/format-byte-size.js';
import {type Entry, getEntryType, renderEntryIcon} from './entry-icon.js';
import {buildRoute, findBaseName, findParentFolder, formatFolderLabel} from './library-client.js';
import {panelStyles} from './office-styles.js';

function formatTime(milliseconds: number) {
    return toLocaleString(createFullDateInUserTimezone(milliseconds), formatPresets.DatetimeMed);
}

/** Everything known about one document or image, like Finder's preview pane. */
export const OfficeVirFileDetails = defineElement<{
    /** `undefined` while no file is selected. */
    file: Library['documents'][number] | undefined;
}>()({
    tagName: 'office-vir-file-details',
    styles: css`
        :host {
            display: flex;
            flex-direction: column;
            gap: 16px;
            padding: 16px;
            overflow-y: auto;
            ${panelStyles}
        }

        .placeholder {
            margin: 0;
            padding: 32px 0;
            text-align: center;
            opacity: 0.7;
        }

        .preview {
            display: flex;
            justify-content: center;

            & img {
                max-width: 100%;
                max-height: 200px;
                object-fit: contain;
                border-radius: 4px;
            }

            & .entry-icon {
                width: 72px;
                height: 72px;
            }
        }

        h2 {
            margin: 0;
            font-size: 16px;
            text-align: center;
            overflow-wrap: anywhere;
        }

        dl {
            display: grid;
            grid-template-columns: max-content 1fr;
            gap: 8px 12px;
            margin: 0;
            font-size: 12px;
        }

        dt {
            opacity: 0.7;
        }

        dd {
            margin: 0;
            overflow-wrap: anywhere;
        }

        a {
            padding: 8px;
            border-radius: 6px;
            background-color: var(--button-hover);
            color: inherit;
            text-align: center;
            text-decoration: none;
        }
    `,
    render({inputs: {file}}) {
        if (!file) {
            return html`
                <p class="placeholder">Select a file to see its details.</p>
            `;
        }
        const entry: Entry = {
            path: file.name,
            storedFile: file,
        };
        const details = [
            {
                label: 'Kind',
                value: getEntryType(entry).label,
            },
            {
                label: 'Size',
                value: formatByteSize(file.size),
            },
            {
                label: 'Where',
                value: formatFolderLabel(findParentFolder(file.name)),
            },
            {
                label: 'Owner',
                value: file.ownerName,
            },
            {
                label: 'Created',
                value: formatTime(file.createdAt),
            },
            {
                label: 'Modified',
                value: formatTime(file.modifiedAt),
            },
            {
                label: 'Open by',
                value: file.userNames.join(', '),
            },
        ];
        return html`
            <div class="preview">
                ${findImageContentType(file.name)
                    ? html`
                          <img
                              alt=""
                              src=${buildRoute(AppRoute.Image, {
                                  name: file.name,
                              })}
                          />
                      `
                    : renderEntryIcon(entry)}
            </div>
            <h2>${findBaseName(file.name)}</h2>
            <dl data-test-id="file-details">
                ${details.map(({label, value}) => {
                    return value
                        ? html`
                              <dt>${label}</dt>
                              <dd>${value}</dd>
                          `
                        : nothing;
                })}
            </dl>
            <a href=${buildDocumentPath(file.id)} target="_blank">Open</a>
        `;
    },
});
