import {assertWrap, check} from '@augment-vir/assert';
import {
    awaitedBlockingMap,
    extractErrorMessage,
    extractExtension,
    getEnumValues,
    HttpMethod,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {convertDuration, createFullDateInUserTimezone} from 'date-vir';
import {
    css,
    type CSSResult,
    defineElement,
    html,
    type HtmlInterpolation,
    listen,
    nothing,
} from 'element-vir';
import {parseUrl, UrlEncoding} from 'url-vir';
import {
    LucideChevronDownIcon,
    LucideChevronRightIcon,
    LucideColumns3Icon,
    LucideDownloadIcon,
    LucideFileTextIcon,
    LucideFolderIcon,
    LucideFolderInputIcon,
    LucideFolderPlusIcon,
    LucideHouseIcon,
    LucideImageIcon,
    LucideInfoIcon,
    LucideLayoutGridIcon,
    LucideListIcon,
    LucideLogOutIcon,
    LucideNotebookPenIcon,
    LucidePencilIcon,
    LucidePlusIcon,
    LucidePresentationIcon,
    LucideSearchIcon,
    LucideSheetIcon,
    LucideTrashIcon,
    LucideUploadIcon,
    LucideUsersIcon,
    PopoverAnchor,
    PopoverTrigger,
    tooltip,
    ViraButton,
    ViraColorVariant,
    ViraDropdown,
    ViraEmphasis,
    ViraIcon,
    type ViraIconSvg,
    ViraInput,
    ViraMenuItem,
    ViraMenuTrigger,
    ViraModal,
    ViraRelativeTime,
    viraTheme,
    ViraThemeClient,
} from 'vira';
import {type libraryShape, type moveRequestShape, type pathRequestShape} from '../library-api.js';
import {AppRoute} from '../server/app-route.js';
import {
    DocumentExtension,
    findImageContentType,
    ImageExtension,
    isStoredFile,
} from '../server/document-formats.js';
import {
    buildRoute,
    fetchLibrary,
    findBaseName,
    findParentFolder,
    joinPath,
    sendRequest,
    uploadFile,
} from './library-client.js';
import {officeStyles} from './office-styles.js';

type Library = typeof libraryShape.runtimeType;

/** How each kind of document looks in the list and in the create buttons. */
const documentTypes: Readonly<
    Record<
        DocumentExtension,
        {
            label: string;
            icon: ViraIconSvg;
            iconStyle: CSSResult;
        }
    >
> = {
    [DocumentExtension.Docx]: {
        label: 'Document',
        icon: LucideFileTextIcon,
        iconStyle: css`
            color: light-dark(#165bc4, #92baff);
        `,
    },
    [DocumentExtension.Xlsx]: {
        label: 'Spreadsheet',
        icon: LucideSheetIcon,
        iconStyle: css`
            color: light-dark(#197348, #76d8a2);
        `,
    },
    [DocumentExtension.Pptx]: {
        label: 'Presentation',
        icon: LucidePresentationIcon,
        iconStyle: css`
            color: light-dark(#b34329, #ff9e86);
        `,
    },
    [DocumentExtension.Markdown]: {
        label: 'Markdown',
        icon: LucideNotebookPenIcon,
        iconStyle: css`
            color: light-dark(#7048a2, #c7a3ff);
        `,
    },
};

/** The extensions of every file the documents folder takes. */
const storedExtensions = [
    ...getEnumValues(DocumentExtension),
    ...getEnumValues(ImageExtension),
];

/** How the home page lays out a folder, like Finder's views. */
enum ViewType {
    Icons = 'icons',
    List = 'list',
    Columns = 'columns',
}

const viewTypes: Readonly<Record<ViewType, {label: string; icon: ViraIconSvg}>> = {
    [ViewType.Icons]: {
        label: 'Icons',
        icon: LucideLayoutGridIcon,
    },
    [ViewType.List]: {
        label: 'List',
        icon: LucideListIcon,
    },
    [ViewType.Columns]: {
        label: 'Columns',
        icon: LucideColumns3Icon,
    },
};

/** Where the browser remembers the last {@link ViewType} picked. */
const viewStorageKey = 'office-vir-view';

function readViewType() {
    const stored = globalThis.localStorage.getItem(viewStorageKey);
    return check.isEnumValue(stored, ViewType) ? stored : ViewType.List;
}

/** A folder, or a document or image when `storedFile` is set. */
type Entry = {
    path: string;
    storedFile: Library['documents'][number] | undefined;
};

function renderEntryIcon({path, storedFile}: Readonly<Entry>) {
    const extension = extractExtension(path).extension;
    const type =
        storedFile && check.isEnumValue(extension, DocumentExtension)
            ? documentTypes[extension]
            : undefined;
    return html`
        <${ViraIcon.assign({
            icon: type?.icon || (storedFile ? LucideImageIcon : LucideFolderIcon),
            fitContainer: true,
        })}
            class="entry-icon"
            style=${type?.iconStyle ||
            css`
                color: light-dark(#aa6c0b, #f6c064);
            `}
        ></${ViraIcon}>
    `;
}

enum DialogType {
    CreateDocument = 'create-document',
    CreateFolder = 'create-folder',
    Rename = 'rename',
    Move = 'move',
    Trash = 'trash',
}

type Dialog = {
    type: DialogType;
    /** What the user typed or picked. */
    value: string;
} & PartialWithUndefined<{
    /** The document, image, or folder the dialog acts on. */
    path: string;
    /** Whether `path` is a folder, whose name has no extension to keep. */
    isFolder: boolean;
    /** The extension of the document the dialog creates. */
    extension: DocumentExtension;
}>;

/** The extension a renamed document or image keeps. A folder's name has none, even with a dot. */
function findRenameSuffix({path, isFolder}: Readonly<Dialog>) {
    return isFolder ? '' : extractExtension(assertWrap.isDefined(path)).extension;
}

/** The body each route {@link postJson} sends to takes. */
type PostBodies = Record<
    AppRoute.CreateDocument | AppRoute.CreateFolder | AppRoute.Trash,
    typeof pathRequestShape.runtimeType
> &
    Record<AppRoute.Move, typeof moveRequestShape.runtimeType>;

async function postJson<const Route extends keyof PostBodies>(
    route: Route,
    body: Readonly<PostBodies[Route]>,
) {
    await sendRequest(buildRoute(route), {
        method: HttpMethod.Post,
        headers: {
            'content-type': 'application/json',
        },
        body: JSON.stringify(body),
    });
}

/** Opens a document in its editor, or shows an image, which has no editor. */
function openDocument(name: string) {
    globalThis.location.href = buildRoute(
        findImageContentType(name) ? AppRoute.Image : AppRoute.Edit,
        {
            name,
        },
    );
}

function readFolderFromUrl() {
    return (
        parseUrl(globalThis.location.href, {
            encoding: UrlEncoding.Decode,
        }).searchParams.folder?.[0] || ''
    );
}

/**
 * Every folder and document to list: everything matching `search`, or else what is in `folder`.
 * Folders come first, by name, then documents, newest first.
 */
function findEntries({
    library,
    folder,
    search,
}: Readonly<{
    library: Readonly<Library>;
    folder: string;
    search: string;
}>) {
    const searchText = search.trim().toLowerCase();
    function isShown(path: string) {
        return searchText
            ? findBaseName(path).toLowerCase().includes(searchText)
            : findParentFolder(path) === folder;
    }
    return [
        ...library.folders
            .filter(isShown)
            .toSorted((first, second) => {
                return first.localeCompare(second);
            })
            .map((path) => {
                return {
                    path,
                    storedFile: undefined,
                };
            }),
        ...library.documents
            .filter(({name}) => isShown(name))
            .toSorted((first, second) => {
                return second.modifiedAt - first.modifiedAt;
            })
            .map((storedFile) => {
                return {
                    path: storedFile.name,
                    storedFile,
                };
            }),
    ];
}

const dialogs: Readonly<
    Record<
        DialogType,
        {
            title: (dialog: Readonly<Dialog>) => string;
            submitLabel: string;
            submitColor: ViraColorVariant;
            /** Whether the dialog has a name input, which must not be empty. */
            hasNameInput: boolean;
            /** The extension the name input shows after the typed name. */
            findSuffix?: (dialog: Readonly<Dialog>) => string | undefined;
            submit: (params: Readonly<{dialog: Dialog; folder: string}>) => Promise<void>;
        }
    >
> = {
    [DialogType.CreateDocument]: {
        title({extension}) {
            return `New ${documentTypes[assertWrap.isDefined(extension)].label.toLowerCase()}`;
        },
        submitLabel: 'Create',
        submitColor: ViraColorVariant.Info,
        hasNameInput: true,
        findSuffix({extension}) {
            return extension;
        },
        async submit({dialog, folder}) {
            const extension = assertWrap.isDefined(dialog.extension);
            const name = joinPath({
                folder,
                name: dialog.value.endsWith(extension)
                    ? dialog.value
                    : `${dialog.value}${extension}`,
            });
            await postJson(AppRoute.CreateDocument, {
                name,
            });
            openDocument(name);
        },
    },
    [DialogType.CreateFolder]: {
        title() {
            return 'New folder';
        },
        submitLabel: 'Create',
        submitColor: ViraColorVariant.Info,
        hasNameInput: true,
        async submit({dialog, folder}) {
            await postJson(AppRoute.CreateFolder, {
                name: joinPath({
                    folder,
                    name: dialog.value,
                }),
            });
        },
    },
    [DialogType.Rename]: {
        title({path}) {
            return `Rename ${findBaseName(assertWrap.isDefined(path))}`;
        },
        submitLabel: 'Rename',
        submitColor: ViraColorVariant.Info,
        hasNameInput: true,
        findSuffix(dialog) {
            return findRenameSuffix(dialog) || undefined;
        },
        async submit({dialog}) {
            const path = assertWrap.isDefined(dialog.path);
            await postJson(AppRoute.Move, {
                from: path,
                to: joinPath({
                    folder: findParentFolder(path),
                    name: `${dialog.value}${findRenameSuffix(dialog)}`,
                }),
            });
        },
    },
    [DialogType.Move]: {
        title({path}) {
            return `Move ${findBaseName(assertWrap.isDefined(path))}`;
        },
        submitLabel: 'Move',
        submitColor: ViraColorVariant.Info,
        hasNameInput: false,
        async submit({dialog}) {
            const path = assertWrap.isDefined(dialog.path);
            await postJson(AppRoute.Move, {
                from: path,
                to: joinPath({
                    folder: dialog.value,
                    name: findBaseName(path),
                }),
            });
        },
    },
    [DialogType.Trash]: {
        title({path}) {
            return `Move ${findBaseName(assertWrap.isDefined(path))} to the trash?`;
        },
        submitLabel: 'Move to trash',
        submitColor: ViraColorVariant.Danger,
        hasNameInput: false,
        async submit({dialog}) {
            await postJson(AppRoute.Trash, {
                name: assertWrap.isDefined(dialog.path),
            });
        },
    },
};

/** The documents home page: browse, search, create, upload, and organize the documents folder. */
export const OfficeVirHome = defineElement<{
    userName: string;
}>()({
    tagName: 'office-vir-home',
    styles: css`
        ${officeStyles}

        :host {
            display: flex;
            flex-direction: column;
            box-sizing: border-box;
            min-height: 100vh;
        }

        .top {
            & .users ${ViraMenuTrigger} {
                margin-right: 14px;
                cursor: pointer;
            }

            & h1 {
                margin: 0;
                font: inherit;
            }

            & .actions {
                padding-left: 10px;
                color: var(--icon-color);
            }
        }

        .breadcrumbs {
            flex-wrap: wrap;
            min-height: 28px;
            height: auto;

            & button {
                max-width: 100%;

                & span {
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
            }
        }

        .ribbon {
            flex-wrap: wrap;
            padding: 10px 12px;
        }

        .menu-divider {
            margin: 4px 0;
            border-top: 1px solid var(--divider);
        }

        .search {
            flex-grow: 1;
            min-width: 160px;
            font: inherit;
        }

        .view-switcher {
            display: flex;
            gap: 4px;
            padding-left: 10px;
            border-left: 1px solid var(--divider);
        }

        @media (max-width: 540px) {
            .search {
                order: 1;
                width: 100%;
            }
            .ribbon {
                gap: 4px;
                padding: 8px;
            }
        }

        .row,
        .row-name,
        .editors {
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .error {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 8px 16px;
            border-radius: 8px;
            background-color: ${viraTheme.colors['vira-red-behind-bg-lowest-contrast'].background
                .value};
            color: ${viraTheme.colors['vira-red-behind-bg-lowest-contrast'].foreground.value};
        }

        .list {
            display: flex;
            flex-direction: column;
            flex-grow: 1;
            margin: 10px 10px 0;
            background-color: light-dark(white, #303030);
            color-scheme: light dark;
            border-radius: 8px;
            box-shadow: 0 1px 3px rgb(0 0 0 / 16%);
            overflow: hidden;

            &.dragging {
                outline: 2px dashed var(--accent);
            }
        }

        .row {
            justify-content: space-between;
            padding: 2px 12px;
            border-bottom: 1px solid var(--divider);

            &:hover {
                background-color: var(--button-hover);
            }
        }

        .caret {
            display: flex;
            flex-shrink: 0;
            width: 20px;
            padding: 0;
            border: none;
            background: none;
            color: inherit;
            cursor: pointer;
        }

        .row-name {
            flex-grow: 1;
            min-width: 0;
            padding: 6px 0;
            border: none;
            background: none;
            color: inherit;
            font: inherit;
            text-align: left;
            cursor: pointer;

            & span {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
        }

        .details {
            display: flex;
            align-items: center;
            gap: 16px;
            flex-shrink: 0;
            opacity: 0.7;
            font-size: 12px;
        }

        .icon-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
            gap: 8px;
            padding: 8px;
        }

        .context-menu {
            display: flex;
        }

        .context-menu-content {
            display: flex;
            flex-direction: column;
        }

        .tile {
            border-radius: 8px;

            &:hover,
            &:focus-within {
                background-color: var(--button-hover);
            }
        }

        .tile-open {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 6px;
            width: 100%;
            padding: 16px 8px 12px;
            border: none;
            background: none;
            color: inherit;
            font: inherit;
            cursor: pointer;

            & .editors {
                font-size: 12px;
                opacity: 0.7;
            }
        }

        .entry-icon {
            flex-shrink: 0;
            width: 16px;
            height: 16px;
        }

        .tile-open .entry-icon {
            width: 48px;
            height: 48px;
        }

        .tile-name {
            display: -webkit-box;
            overflow: hidden;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
            text-align: center;
            overflow-wrap: anywhere;
        }

        .columns {
            display: flex;
            overflow-x: auto;
            flex-grow: 1;
            min-height: 320px;
        }

        .column {
            display: flex;
            flex-direction: column;
            flex-shrink: 0;
            width: 240px;
            padding: 4px;
            border-right: 1px solid var(--divider);
        }

        .column-item {
            display: flex;
            align-items: center;
            gap: 4px;
            padding: 0 4px 0 8px;
            border-radius: 6px;

            & .row-name {
                padding: 6px 0;
            }

            &:hover,
            &:focus-within {
                background-color: var(--button-hover);
            }

            &.selected {
                background-color: ${viraTheme.colors['vira-blue-behind-bg-decoration'].background
                    .value};
            }
        }

        .empty {
            padding: 32px;
            text-align: center;
            opacity: 0.7;
        }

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

        input[type='file'] {
            display: none;
        }
    `,
    state() {
        return {
            library: undefined satisfies Library | undefined as Library | undefined,
            folder: readFolderFromUrl(),
            view: readViewType(),
            /** The folders the list view shows the contents of below their own row. */
            expandedFolders: [] satisfies ReadonlyArray<string> as ReadonlyArray<string>,
            search: '',
            error: '',
            dialog: undefined satisfies Dialog | undefined as Dialog | undefined,
            isDragging: false,
            isBusy: false,
            removeListeners: undefined satisfies (() => void) | undefined as
                | (() => void)
                | undefined,
        };
    },
    init({state, updateState}) {
        async function refresh() {
            try {
                updateState({
                    library: await fetchLibrary(),
                });
            } catch (error) {
                updateState({
                    error: extractErrorMessage(error),
                });
            }
        }
        /** Keeps who is editing each document current. */
        const intervalId = globalThis.setInterval(
            () => {
                if (!globalThis.document.hidden && !state.dialog) {
                    void refresh();
                }
            },
            convertDuration(
                {
                    seconds: 5,
                },
                {
                    milliseconds: true,
                },
            ).milliseconds,
        );
        function readFolder() {
            updateState({
                folder: readFolderFromUrl(),
            });
        }
        globalThis.addEventListener('popstate', readFolder);
        /** Follows the system's light or dark setting. */
        const themeClient = new ViraThemeClient();
        updateState({
            removeListeners() {
                themeClient.destroy();
                globalThis.clearInterval(intervalId);
                globalThis.removeEventListener('popstate', readFolder);
            },
        });
        void refresh();
    },
    cleanup({state}) {
        state.removeListeners?.();
    },
    render({state, updateState, inputs, host}) {
        /** Runs `action`, then reloads the list, showing any error. */
        async function runAction(action: () => Promise<void>) {
            updateState({
                isBusy: true,
                error: '',
            });
            try {
                await action();
                updateState({
                    library: await fetchLibrary(),
                });
            } catch (error) {
                updateState({
                    error: extractErrorMessage(error),
                });
            } finally {
                updateState({
                    isBusy: false,
                });
            }
        }
        function goToFolder(folder: string) {
            globalThis.history.pushState(
                undefined,
                '',
                folder
                    ? buildRoute(AppRoute.List, {
                          folder,
                      })
                    : AppRoute.List,
            );
            updateState({
                folder,
                search: '',
            });
        }
        function openDialog(dialog: Dialog) {
            updateState({
                dialog,
                error: '',
            });
        }
        async function upload(files: ReadonlyArray<File>) {
            await runAction(async () => {
                const unsupported = files.filter((file) => !isStoredFile(file.name));
                const errors = [
                    ...(await awaitedBlockingMap(
                        files.filter((file) => isStoredFile(file.name)),
                        async (file) => {
                            try {
                                await uploadFile({
                                    file,
                                    name: joinPath({
                                        folder: state.folder,
                                        name: file.name,
                                    }),
                                });
                                return undefined;
                            } catch (error) {
                                return extractErrorMessage(error);
                            }
                        },
                    )),
                    unsupported.length
                        ? `Only ${storedExtensions.join(', ')} files can be uploaded, so ${unsupported.map(({name}) => name).join(', ')} was skipped.`
                        : undefined,
                ].filter(check.isTruthy);
                if (errors.length) {
                    throw new Error(errors.join(' '));
                }
            });
        }
        function isSubmitDisabled(dialog: Readonly<Dialog>) {
            return state.isBusy || (dialogs[dialog.type].hasNameInput && !dialog.value.trim());
        }
        async function submitDialog() {
            const dialog = state.dialog;
            if (!dialog || isSubmitDisabled(dialog)) {
                return;
            }
            await runAction(async () => {
                await dialogs[dialog.type].submit({
                    dialog,
                    folder: state.folder,
                });
                updateState({
                    dialog: undefined,
                });
            });
        }

        const entries = state.library
            ? findEntries({
                  library: state.library,
                  folder: state.folder,
                  search: state.search,
              })
            : undefined;

        /** Wraps an item's own markup so that right clicking it opens the item's actions. */
        function renderWithContextMenu({
            entry: {path, storedFile},
            content,
        }: Readonly<{
            entry: Readonly<Entry>;
            content: HtmlInterpolation;
        }>) {
            return html`
                <${ViraMenuTrigger.assign({
                    trigger: PopoverTrigger.ContextMenu,
                    popoverAnchor: PopoverAnchor.Mouse,
                    useInsideFocus: true,
                })}
                    class="context-menu"
                >
                    <div
                        class="context-menu-content"
                        slot=${ViraMenuTrigger.slotNames['vira-menu-trigger-trigger']}
                    >
                        ${content}
                    </div>
                    ${storedFile
                        ? html`
                              <${ViraMenuItem.assign({
                                  iconOverride: LucideDownloadIcon,
                              })}
                                  ${listen(ViraMenuItem.events.activate, () => {
                                      globalThis.location.href = buildRoute(AppRoute.Download, {
                                          name: path,
                                      });
                                  })}
                              >
                                  Download
                              </${ViraMenuItem}>
                          `
                        : nothing}
                    <${ViraMenuItem.assign({
                        iconOverride: LucidePencilIcon,
                    })}
                        data-test-id="rename"
                        ${listen(ViraMenuItem.events.activate, () => {
                            openDialog({
                                type: DialogType.Rename,
                                path,
                                isFolder: !storedFile,
                                value: storedFile
                                    ? extractExtension(path).basename
                                    : findBaseName(path),
                            });
                        })}
                    >
                        Rename
                    </${ViraMenuItem}>
                    <${ViraMenuItem.assign({
                        iconOverride: LucideFolderInputIcon,
                    })}
                        ${listen(ViraMenuItem.events.activate, () => {
                            openDialog({
                                type: DialogType.Move,
                                path,
                                value: findParentFolder(path),
                            });
                        })}
                    >
                        Move
                    </${ViraMenuItem}>
                    <${ViraMenuItem.assign({
                        iconOverride: LucideTrashIcon,
                    })}
                        data-test-id="trash"
                        ${listen(ViraMenuItem.events.activate, () => {
                            openDialog({
                                type: DialogType.Trash,
                                path,
                                value: '',
                            });
                        })}
                    >
                        Move to trash
                    </${ViraMenuItem}>
                </${ViraMenuTrigger}>
            `;
        }

        function openEntry({path, storedFile}: Readonly<Entry>) {
            if (storedFile) {
                openDocument(path);
            } else {
                goToFolder(path);
            }
        }

        function renderEntryName({path}: Readonly<Entry>) {
            return state.search ? path : findBaseName(path);
        }

        function renderEditors({storedFile}: Readonly<Entry>) {
            return storedFile?.userNames.length
                ? html`
                      <span class="editors">
                          <${ViraIcon.assign({
                              icon: LucideUsersIcon,
                          })}></${ViraIcon}>
                          ${storedFile.userNames.join(', ')}
                      </span>
                  `
                : nothing;
        }

        function findEntryTestId({storedFile}: Readonly<Entry>) {
            return storedFile ? 'document-row' : 'folder-row';
        }

        function renderColumn({
            entries,
            selected,
        }: Readonly<{
            entries: ReadonlyArray<Readonly<Entry>>;
            selected: string | undefined;
        }>) {
            return html`
                <div class="column">
                    ${entries.length
                        ? entries.map((entry) => {
                              return renderWithContextMenu({
                                  entry,
                                  content: html`
                                      <div
                                          class="column-item ${entry.path === selected
                                              ? 'selected'
                                              : ''}"
                                          data-test-id=${findEntryTestId(entry)}
                                      >
                                          <button
                                              class="row-name"
                                              ${listen('click', () => openEntry(entry))}
                                          >
                                              ${renderEntryIcon(entry)}
                                              <span>${renderEntryName(entry)}</span>
                                          </button>
                                          ${entry.storedFile
                                              ? nothing
                                              : html`
                                                    <${ViraIcon.assign({
                                                        icon: LucideChevronRightIcon,
                                                    })}></${ViraIcon}>
                                                `}
                                      </div>
                                  `,
                              });
                          })
                        : html`
                              <p class="empty">Empty</p>
                          `}
                </div>
            `;
        }

        /** The annotation is needed because this calls itself for expanded folders. */
        function renderListRows({
            entries,
            depth,
        }: Readonly<{
            entries: ReadonlyArray<Readonly<Entry>>;
            depth: number;
        }>): HtmlInterpolation[] {
            return entries.map((entry) => {
                const isExpanded =
                    !entry.storedFile &&
                    !state.search &&
                    state.expandedFolders.includes(entry.path);
                return [
                    renderWithContextMenu({
                        entry,
                        content: html`
                            <div
                                class="row"
                                data-test-id=${findEntryTestId(entry)}
                                style=${css`
                                    padding-left: ${depth * 20 + 8}px;
                                `}
                            >
                                ${entry.storedFile || state.search
                                    ? html`
                                          <span class="caret"></span>
                                      `
                                    : html`
                                          <button
                                              class="caret"
                                              aria-label=${isExpanded ? 'Collapse' : 'Expand'}
                                              data-test-id="expand-folder"
                                              ${listen('click', () => {
                                                  updateState({
                                                      expandedFolders: isExpanded
                                                          ? state.expandedFolders.filter(
                                                                (folder) => folder !== entry.path,
                                                            )
                                                          : [
                                                                ...state.expandedFolders,
                                                                entry.path,
                                                            ],
                                                  });
                                              })}
                                          >
                                              <${ViraIcon.assign({
                                                  icon: isExpanded
                                                      ? LucideChevronDownIcon
                                                      : LucideChevronRightIcon,
                                              })}></${ViraIcon}>
                                          </button>
                                      `}
                                <button
                                    class="row-name"
                                    ${listen('click', () => {
                                        if (entry.storedFile) {
                                            openDocument(entry.path);
                                        }
                                    })}
                                    ${listen('dblclick', () => {
                                        if (!entry.storedFile) {
                                            goToFolder(entry.path);
                                        }
                                    })}
                                >
                                    ${renderEntryIcon(entry)}
                                    <span>${renderEntryName(entry)}</span>
                                </button>
                                ${entry.storedFile
                                    ? html`
                                          <div class="details">
                                              ${renderEditors(entry)}
                                              <${ViraRelativeTime.assign({
                                                  time: createFullDateInUserTimezone(
                                                      entry.storedFile.modifiedAt,
                                                  ),
                                              })}></${ViraRelativeTime}>
                                          </div>
                                      `
                                    : nothing}
                            </div>
                        `,
                    }),
                    isExpanded && state.library
                        ? renderListRows({
                              entries: findEntries({
                                  library: state.library,
                                  folder: entry.path,
                                  search: '',
                              }),
                              depth: depth + 1,
                          })
                        : nothing,
                ];
            });
        }

        const viewRenderers: Record<
            ViewType,
            (entries: ReadonlyArray<Readonly<Entry>>) => HtmlInterpolation
        > = {
            [ViewType.Icons](entries) {
                return html`
                    <div class="icon-grid">
                        ${entries.map((entry) => {
                            return renderWithContextMenu({
                                entry,
                                content: html`
                                    <div class="tile" data-test-id=${findEntryTestId(entry)}>
                                        <button
                                            class="tile-open"
                                            ${listen('click', () => openEntry(entry))}
                                        >
                                            ${renderEntryIcon(entry)}
                                            <span class="tile-name">${renderEntryName(entry)}</span>
                                            ${renderEditors(entry)}
                                        </button>
                                    </div>
                                `,
                            });
                        })}
                    </div>
                `;
            },
            [ViewType.List](entries) {
                return renderListRows({
                    entries,
                    depth: 0,
                });
            },
            [ViewType.Columns](entries) {
                if (state.search || !state.library) {
                    return html`
                        <div class="columns">
                            ${renderColumn({
                                entries,
                                selected: undefined,
                            })}
                        </div>
                    `;
                }
                const library = state.library;
                /** Every folder from the documents folder down to the open one. */
                const levels = [
                    '',
                    ...folderPaths,
                ];
                return html`
                    <div class="columns">
                        ${levels.map((level, index) => {
                            return renderColumn({
                                entries: findEntries({
                                    library,
                                    folder: level,
                                    search: '',
                                }),
                                selected: levels[index + 1],
                            });
                        })}
                    </div>
                `;
            },
        };

        function renderList() {
            if (!entries) {
                return html`
                    <p class="empty">Loading…</p>
                `;
            }
            /** Columns always show the open folder's column, even when it is empty. */
            const isEmpty = !entries.length && (state.view !== ViewType.Columns || !!state.search);
            return isEmpty
                ? html`
                      <p class="empty">
                          ${state.search
                              ? 'Nothing matches that search.'
                              : 'This folder is empty. Create a document, or drop files here to upload them.'}
                      </p>
                  `
                : viewRenderers[state.view](entries);
        }

        function renderDialog(dialog: Readonly<Dialog>) {
            const folderOptions = [
                {
                    value: '',
                    label: 'Documents',
                },
                ...(state.library?.folders || [])
                    .filter((folder) => {
                        return folder !== dialog.path && !folder.startsWith(`${dialog.path}/`);
                    })
                    .toSorted()
                    .map((folder) => {
                        return {
                            value: folder,
                            label: `Documents/${folder}`,
                        };
                    }),
            ];
            const field: Record<DialogType, () => HtmlInterpolation> = {
                [DialogType.CreateDocument]: renderNameInput,
                [DialogType.CreateFolder]: renderNameInput,
                [DialogType.Rename]: renderNameInput,
                [DialogType.Move]() {
                    return html`
                        <${ViraDropdown.assign({
                            options: folderOptions,
                            selected: [
                                dialog.value,
                            ],
                            label: 'Move to',
                        })}
                            ${listen(ViraDropdown.events.selectedValuesChange, (event) => {
                                updateState({
                                    dialog: {
                                        ...dialog,
                                        value: event.detail[0] || '',
                                    },
                                });
                            })}
                        ></${ViraDropdown}>
                    `;
                },
                [DialogType.Trash]() {
                    return html`
                        <p>You can restore it from the trash folder in the data folder.</p>
                    `;
                },
            };
            function renderNameInput() {
                return html`
                    <${ViraInput.assign({
                        value: dialog.value,
                        placeholder: 'Name',
                        suffix: dialogs[dialog.type].findSuffix?.(dialog),
                    })}
                        data-test-id="dialog-name"
                        ${listen(ViraInput.events.valueChange, (event) => {
                            updateState({
                                dialog: {
                                    ...dialog,
                                    value: event.detail,
                                },
                            });
                        })}
                        ${listen('keydown', async (event) => {
                            if (event.key === 'Enter') {
                                await submitDialog();
                            }
                        })}
                    ></${ViraInput}>
                `;
            }
            return html`
                <${ViraModal.assign({
                    open: true,
                    modalTitle: dialogs[dialog.type].title(dialog),
                })}
                    ${listen(ViraModal.events.modalClose, () => {
                        updateState({
                            dialog: undefined,
                        });
                    })}
                >
                    <div class="dialog-body">
                        ${field[dialog.type]()}
                        ${state.error
                            ? html`
                                  <div class="error" role="alert">${state.error}</div>
                              `
                            : nothing}
                        <div class="dialog-buttons">
                            <${ViraButton.assign({
                                text: 'Cancel',
                                buttonEmphasis: ViraEmphasis.Subtle,
                            })}
                                ${listen('click', () => {
                                    updateState({
                                        dialog: undefined,
                                    });
                                })}
                            ></${ViraButton}>
                            <${ViraButton.assign({
                                text: dialogs[dialog.type].submitLabel,
                                color: dialogs[dialog.type].submitColor,
                                isDisabled: isSubmitDisabled(dialog),
                            })}
                                data-test-id="dialog-submit"
                                ${listen('click', submitDialog)}
                            ></${ViraButton}>
                        </div>
                    </div>
                </${ViraModal}>
            `;
        }

        /** The open folder and each folder above it, outermost first. */
        const folderPaths = state.folder
            .split('/')
            .filter(Boolean)
            .map((segment, index, segments) => {
                return segments.slice(0, index + 1).join('/');
            });

        return html`
            <header class="top">
                <div class="actions">
                    <button
                        aria-label="Documents"
                        ${tooltip('Documents')}
                        ${listen('click', () => goToFolder(''))}
                    >
                        <${ViraIcon.assign({
                            icon: LucideFolderIcon,
                        })}></${ViraIcon}>
                    </button>
                </div>
                <h1 class="title">office-vir</h1>
                <div class="users">
                    <form method="post" action=${AppRoute.Logout}>
                        <button aria-label="Log out" ${tooltip('Log out')}>
                            <${ViraIcon.assign({
                                icon: LucideLogOutIcon,
                            })}></${ViraIcon}>
                        </button>
                    </form>
                    <${ViraMenuTrigger}>
                        <span
                            class="user"
                            slot=${ViraMenuTrigger.slotNames['vira-menu-trigger-trigger']}
                            data-test-id="account"
                            ${tooltip(inputs.userName)}
                        >
                            ${inputs.userName.slice(0, 1).toUpperCase()}
                        </span>
                        <${ViraMenuItem.assign({
                            iconOverride: LucideInfoIcon,
                        })}
                            data-test-id="about"
                            ${listen(ViraMenuItem.events.activate, () => {
                                globalThis.location.href = AppRoute.About;
                            })}
                        >
                            About and licenses
                        </${ViraMenuItem}>
                    </${ViraMenuTrigger}>
                </div>
            </header>
            <nav class="breadcrumbs" aria-label="Folder">
                <button
                    aria-current=${!folderPaths.length}
                    ${listen('click', () => goToFolder(''))}
                >
                    <${ViraIcon.assign({
                        icon: LucideHouseIcon,
                    })}></${ViraIcon}>
                    Documents
                </button>
                ${folderPaths.map((folderPath, index) => {
                    return html`
                        <${ViraIcon.assign({
                            icon: LucideChevronRightIcon,
                        })}></${ViraIcon}>
                        <button
                            aria-current=${index === folderPaths.length - 1}
                            ${listen('click', () => {
                                goToFolder(folderPath);
                            })}
                        >
                            <span>${findBaseName(folderPath)}</span>
                        </button>
                    `;
                })}
            </nav>
            <div class="ribbon">
                <${ViraMenuTrigger}>
                    <button
                        slot=${ViraMenuTrigger.slotNames['vira-menu-trigger-trigger']}
                        data-test-id="new"
                    >
                        <${ViraIcon.assign({
                            icon: LucidePlusIcon,
                        })}></${ViraIcon}>
                        New
                        <${ViraIcon.assign({
                            icon: LucideChevronDownIcon,
                        })}></${ViraIcon}>
                    </button>
                    ${getEnumValues(DocumentExtension).map((extension) => {
                        return html`
                            <${ViraMenuItem.assign({
                                iconOverride: documentTypes[extension].icon,
                            })}
                                data-test-id="create-${extension.slice(1)}"
                                ${listen(ViraMenuItem.events.activate, () => {
                                    openDialog({
                                        type: DialogType.CreateDocument,
                                        extension,
                                        value: '',
                                    });
                                })}
                            >
                                ${documentTypes[extension].label}
                            </${ViraMenuItem}>
                        `;
                    })}
                    <div class="menu-divider"></div>
                    <${ViraMenuItem.assign({
                        iconOverride: LucideFolderPlusIcon,
                    })}
                        data-test-id="create-folder"
                        ${listen(ViraMenuItem.events.activate, () => {
                            openDialog({
                                type: DialogType.CreateFolder,
                                value: '',
                            });
                        })}
                    >
                        Folder
                    </${ViraMenuItem}>
                </${ViraMenuTrigger}>
                <button
                    ?disabled=${state.isBusy}
                    ${listen('click', () => {
                        host.shadowRoot
                            .querySelector<HTMLInputElement>('input[type=file]')
                            ?.click();
                    })}
                >
                    <${ViraIcon.assign({
                        icon: LucideUploadIcon,
                    })}></${ViraIcon}>
                    Upload
                </button>
                <input
                    type="file"
                    multiple
                    accept=${storedExtensions.join(',')}
                    ${listen('change', async (event) => {
                        const input = assertWrap.instanceOf(event.target, HTMLInputElement);
                        const files = [...(input.files || [])];
                        input.value = '';
                        await upload(files);
                    })}
                />
                <${ViraInput.assign({
                    value: state.search,
                    placeholder: 'Search all documents',
                    icon: LucideSearchIcon,
                    showClearButton: true,
                })}
                    class="search"
                    data-test-id="search"
                    ${listen(ViraInput.events.valueChange, (event) => {
                        updateState({
                            search: event.detail,
                        });
                    })}
                ></${ViraInput}>
                <div class="view-switcher" role="group" aria-label="View">
                    ${getEnumValues(ViewType).map((view) => {
                        return html`
                            <button
                                aria-label=${viewTypes[view].label}
                                aria-pressed=${view === state.view}
                                data-test-id="view-${view}"
                                ${tooltip(viewTypes[view].label)}
                                ${listen('click', () => {
                                    globalThis.localStorage.setItem(viewStorageKey, view);
                                    updateState({
                                        view,
                                    });
                                })}
                            >
                                <${ViraIcon.assign({
                                    icon: viewTypes[view].icon,
                                })}></${ViraIcon}>
                            </button>
                        `;
                    })}
                </div>
            </div>
            ${state.error && !state.dialog
                ? html`
                      <div class="error" role="alert">
                          ${state.error}
                          <${ViraButton.assign({
                              text: 'Dismiss',
                              buttonEmphasis: ViraEmphasis.Subtle,
                          })}
                              ${listen('click', () => {
                                  updateState({
                                      error: '',
                                  });
                              })}
                          ></${ViraButton}>
                      </div>
                  `
                : nothing}
            <div
                class="list ${state.isDragging ? 'dragging' : ''}"
                ${listen('dragover', (event) => {
                    event.preventDefault();
                    if (!state.isDragging) {
                        updateState({
                            isDragging: true,
                        });
                    }
                })}
                ${listen('dragleave', () => {
                    updateState({
                        isDragging: false,
                    });
                })}
                ${listen('drop', async (event) => {
                    event.preventDefault();
                    updateState({
                        isDragging: false,
                    });
                    await upload([...(event.dataTransfer?.files || [])]);
                })}
            >
                ${renderList()}
            </div>
            ${state.dialog ? renderDialog(state.dialog) : nothing}
        `;
    },
});
