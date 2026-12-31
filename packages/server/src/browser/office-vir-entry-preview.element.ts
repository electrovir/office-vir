import {css, defineElement, html, listen} from 'element-vir';
import {type Library} from '../library-api.js';
import {AppRoute} from '../server/app-route.js';
import {
    findDocumentFormat,
    findImageContentType,
    hasPageThumbnail,
} from '../server/document-formats.js';
import {type Entry, renderEntryIcon} from './entry-icon.js';
import {buildRoute} from './library-client.js';

/** Where the picture of `file` loads from, or `undefined` when it has none. */
function findPreview({name, modifiedAt}: Readonly<Library['documents'][number]>) {
    const format = findDocumentFormat(name);
    if (format && hasPageThumbnail[format.editor]) {
        /** The modified time makes the browser load the thumbnail again once the file changes. */
        return {
            url: buildRoute(AppRoute.Thumbnail, {
                name,
                modifiedAt: `${modifiedAt}`,
            }),
            isPage: true,
        };
    }
    return findImageContentType(name)
        ? {
              url: buildRoute(AppRoute.Image, {
                  name,
              }),
              isPage: false,
          }
        : undefined;
}

/**
 * The picture of an image, or of a Euro-Office document's first page, falling back to the entry's
 * icon for anything else or when the picture fails to load. `--entry-preview-size` caps the
 * picture's height and `--entry-preview-icon-size` sets the icon's size.
 */
export const OfficeVirEntryPreview = defineElement<{
    entry: Readonly<Entry>;
}>()({
    tagName: 'office-vir-entry-preview',
    state() {
        return {
            /** The picture that failed to load, so the icon shows in its place. */
            failedUrl: undefined as string | undefined,
        };
    },
    styles: css`
        :host {
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
        }

        img {
            max-width: 100%;
            max-height: var(--entry-preview-size);
            object-fit: contain;
            border-radius: 4px;
        }

        img.page {
            border: 1px solid var(--divider);
            /** Euro-Office draws pages with a transparent background. */
            background-color: white;
        }

        .entry-icon {
            width: var(--entry-preview-icon-size);
            height: var(--entry-preview-icon-size);
        }
    `,
    render({inputs: {entry}, state, updateState}) {
        const preview = entry.storedFile && findPreview(entry.storedFile);
        return preview && preview.url !== state.failedUrl
            ? html`
                  <img
                      alt=""
                      draggable="false"
                      class=${preview.isPage ? 'page' : ''}
                      loading="lazy"
                      src=${preview.url}
                      ${listen('error', () => {
                          updateState({
                              failedUrl: preview.url,
                          });
                      })}
                  />
              `
            : renderEntryIcon(entry);
    },
});
