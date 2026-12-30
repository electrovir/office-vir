import {assertWrap, check} from '@augment-vir/assert';
import {
    awaitedBlockingMap,
    extractErrorMessage,
    extractExtension,
    getEnumValues,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {convertDuration, createFullDateInUserTimezone} from 'date-vir';
import {
    css,
    defineElement,
    defineElementEvent,
    html,
    type HtmlInterpolation,
    listen,
    nothing,
} from 'element-vir';
import {assertWrapValidShape} from 'object-shape-tester';
import {
    LucideChevronDownIcon,
    LucideChevronRightIcon,
    LucideColumns3Icon,
    LucideDownloadIcon,
    LucideFolderIcon,
    LucideFolderInputIcon,
    LucideFolderPlusIcon,
    LucideHouseIcon,
    LucideLayoutGridIcon,
    LucideListIcon,
    LucideLogOutIcon,
    LucidePencilIcon,
    LucidePlusIcon,
    LucideSearchIcon,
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
} from 'vira';
import {buildDocumentPath} from '../document-path.js';
import {createdDocumentShape, type Library, type moveRequestShape} from '../library-api.js';
import {AppRoute} from '../server/app-route.js';
import {
    assertNoReservedCharacter,
    DocumentExtension,
    hasReservedCharacter,
    ImageExtension,
    isStoredFile,
} from '../server/document-formats.js';
import {listParentFolders} from '../util/list-parent-folders.js';
import {findPathSpelling, isPathWithin} from '../util/path-key.js';
import {documentTypes, type Entry, renderEntryIcon} from './entry-icon.js';
import {
    buildRoute,
    fetchLibrary,
    findBaseName,
    findParentFolder,
    formatFolderLabel,
    joinPath,
    postJson,
    uploadFile,
} from './library-client.js';
import {dialogStyles, errorStyles, officeStyles, panelStyles} from './office-styles.js';
import {OfficeVirEntryPreview} from './office-vir-entry-preview.element.js';
import {OfficeVirFileDetails} from './office-vir-file-details.element.js';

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

enum DialogType {
    CreateDocument = 'create-document',
    CreateFolder = 'create-folder',
    Rename = 'rename',
    Move = 'move',
    Trash = 'trash',
}

type Selection = {
    fileId: string;
    folder: string;
};

/** A document, image, or folder that the user is dragging to another folder. */
type Move = {
    path: string;
    /** The folder it would move to if dropped now, where `''` is the documents folder itself. */
    folder: string | undefined;
};

type Dialog = {
    type: DialogType;
    /** The document, image, or folder the dialog acts on, or the folder it creates in. */
    path: string;
    /** What the user typed or picked. */
    value: string;
} & PartialWithUndefined<{
    /** Whether the renamed `path` is a folder, whose name has no extension to keep. */
    isFolder: boolean;
    /** The extension of the document the dialog creates. */
    extension: DocumentExtension;
}>;

/** The extension a renamed document or image keeps. A folder's name has none, even with a dot. */
function findRenameSuffix({path, isFolder}: Readonly<Dialog>) {
    return isFolder ? '' : extractExtension(path).extension;
}

/** Whether the document, image, or folder `path` can move into `folder`. */
function canMoveInto({path, folder}: Readonly<{path: string; folder: string}>) {
    return (
        !isPathWithin({
            path: folder,
            parent: path,
        }) && !hasReservedCharacter(folder)
    );
}

/** Where the document, image, or folder `path` ends up once it moves into `folder`. */
function findPathInFolder({path, folder}: Readonly<{path: string; folder: string}>) {
    return joinPath({
        folder,
        name: findBaseName(path),
    });
}

/** Opens a document or image in a new tab, or in this one when the browser blocks the new one. */
function openFile(fileId: string) {
    const path = buildDocumentPath(fileId);
    if (!globalThis.open(path, '_blank')) {
        globalThis.location.assign(path);
    }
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
            submit: (
                params: Readonly<{
                    dialog: Dialog;
                    moveEntry: (
                        params: Readonly<typeof moveRequestShape.runtimeType>,
                    ) => Promise<void>;
                }>,
            ) => Promise<void>;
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
        async submit({dialog}) {
            const extension = assertWrap.isDefined(dialog.extension);
            const name = joinPath({
                folder: dialog.path,
                name: dialog.value.endsWith(extension)
                    ? dialog.value
                    : `${dialog.value}${extension}`,
            });
            const response = await postJson(AppRoute.CreateDocument, {
                name,
            });
            openFile(assertWrapValidShape(await response.json(), createdDocumentShape).id);
        },
    },
    [DialogType.CreateFolder]: {
        title() {
            return 'New folder';
        },
        submitLabel: 'Create',
        submitColor: ViraColorVariant.Info,
        hasNameInput: true,
        async submit({dialog}) {
            await postJson(AppRoute.CreateFolder, {
                name: joinPath({
                    folder: dialog.path,
                    name: dialog.value,
                }),
            });
        },
    },
    [DialogType.Rename]: {
        title({path}) {
            return `Rename ${findBaseName(path)}`;
        },
        submitLabel: 'Rename',
        submitColor: ViraColorVariant.Info,
        hasNameInput: true,
        findSuffix(dialog) {
            return findRenameSuffix(dialog) || undefined;
        },
        async submit({dialog, moveEntry}) {
            await moveEntry({
                from: dialog.path,
                to: joinPath({
                    folder: findParentFolder(dialog.path),
                    name: `${dialog.value}${findRenameSuffix(dialog)}`,
                }),
            });
        },
    },
    [DialogType.Move]: {
        title({path}) {
            return `Move ${findBaseName(path)}`;
        },
        submitLabel: 'Move',
        submitColor: ViraColorVariant.Info,
        hasNameInput: false,
        async submit({dialog, moveEntry}) {
            await moveEntry({
                from: dialog.path,
                to: findPathInFolder({
                    path: dialog.path,
                    folder: dialog.value,
                }),
            });
        },
    },
    [DialogType.Trash]: {
        title({path}) {
            return `Move ${findBaseName(path)} to the trash?`;
        },
        submitLabel: 'Move to trash',
        submitColor: ViraColorVariant.Danger,
        hasNameInput: false,
        async submit({dialog}) {
            await postJson(AppRoute.Trash, {
                name: dialog.path,
            });
        },
    },
};

/** The documents home page: browse, search, create, upload, and organize the documents folder. */
export const OfficeVirHome = defineElement<{
    userName: string;
    /** The open folder as the address spells it, where `''` is the documents folder itself. */
    folder: string;
}>()({
    tagName: 'office-vir-home',
    events: {
        /** The folder the user wants to open. */
        folderChange: defineElementEvent<string>(),
    },
    styles: css`
        ${officeStyles}

        :host {
            display: flex;
            flex-direction: column;
            box-sizing: border-box;
            min-height: 100vh;
        }

        .top {
            & a.user {
                text-decoration: none;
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
        }

        .browser {
            display: flex;
            align-items: stretch;
            flex-grow: 1;
            gap: 10px;
            margin: 10px 10px 0;
        }

        ${OfficeVirFileDetails} {
            position: sticky;
            top: 10px;
            flex-shrink: 0;
            align-self: flex-start;
            box-sizing: border-box;
            width: 280px;
            max-height: calc(100vh - 20px);
        }

        @media (max-width: 720px) {
            .browser {
                flex-direction: column;
            }

            ${OfficeVirFileDetails} {
                top: auto;
                bottom: 0;
                align-self: stretch;
                width: auto;
                /**
                 * Fixed, since a pane that grows to fit the file that a first click selects can
                 * cover its row before the second click of a double click.
                 */
                height: 40vh;
            }
        }

        .list {
            display: flex;
            flex-direction: column;
            flex-grow: 1;
            min-width: 0;
            ${panelStyles}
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
            flex-grow: 1;
            grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
            align-content: start;
            gap: 8px;
            padding: 8px;
        }

        .context-menu {
            display: flex;
        }

        .new-menu-area {
            position: relative;
            /** Keeps the New menu's negative z-index above this element's own background. */
            isolation: isolate;
            padding-bottom: 32px;
            pointer-events: none;

            & > .context-menu,
            & > .new-menu {
                pointer-events: auto;
            }
        }

        .new-menu {
            position: absolute;
            inset: 0;
            z-index: -1;
        }

        .list-area {
            display: flex;
            flex-direction: column;
            flex-grow: 1;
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

        .tile-open ${OfficeVirEntryPreview} {
            width: 100%;
            height: 96px;
            --entry-preview-size: 96px;
            --entry-preview-icon-size: 48px;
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
        }

        .row,
        .tile,
        .column-item {
            &.selected {
                background-color: ${viraTheme.colors['vira-blue-behind-bg-decoration'].background
                    .value};
            }
        }

        .drop-target {
            outline: 2px dashed var(--accent);
            outline-offset: -2px;
        }

        .empty {
            padding: 32px;
            text-align: center;
            opacity: 0.7;
        }

        ${dialogStyles}
        ${errorStyles}

        input[type='file'] {
            display: none;
        }
    `,
    state() {
        return {
            library: undefined satisfies Library | undefined as Library | undefined,
            view: readViewType(),
            /** The folders the list view shows the contents of below their own row. */
            expandedFolders: [] satisfies ReadonlyArray<string> as ReadonlyArray<string>,
            search: '',
            /** The file whose details show, for as long as the folder it was picked in is open. */
            selection: undefined satisfies Selection | undefined as Selection | undefined,
            error: '',
            dialog: undefined satisfies Dialog | undefined as Dialog | undefined,
            isDraggingFiles: false,
            move: undefined satisfies Move | undefined as Move | undefined,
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
                if (!globalThis.document.hidden && !state.dialog && !state.move) {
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
        updateState({
            removeListeners() {
                globalThis.clearInterval(intervalId);
            },
        });
        void refresh();
    },
    cleanup({state}) {
        state.removeListeners?.();
    },
    render({state, updateState, inputs, host, dispatch, events}) {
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
            dispatch(
                new events.folderChange({
                    detail: folder,
                }),
            );
            updateState({
                search: '',
                selection: undefined,
            });
        }
        /** Moves or renames a document, image, or folder, following the open folder if it moves too. */
        async function moveEntry({from, to}: Readonly<typeof moveRequestShape.runtimeType>) {
            await postJson(AppRoute.Move, {
                from,
                to,
            });
            if (
                isPathWithin({
                    path: openFolder,
                    parent: from,
                })
            ) {
                goToFolder(`${to}${openFolder.slice(from.length)}`);
            }
        }
        function openDialog(dialog: Dialog) {
            updateState({
                dialog,
                error: '',
            });
        }
        async function upload(files: ReadonlyArray<File>) {
            await runAction(async () => {
                const unsupported = files.filter((file) => {
                    /**
                     * A name with # or ? reads as having no extension, so leave it to
                     * `assertNoReservedCharacter`, which says what is wrong with it.
                     */
                    return !isStoredFile(file.name) && !hasReservedCharacter(file.name);
                });
                const errors = [
                    ...(await awaitedBlockingMap(
                        files.filter((file) => !unsupported.includes(file)),
                        async (file) => {
                            try {
                                assertNoReservedCharacter(file.name);
                                await uploadFile({
                                    file,
                                    name: joinPath({
                                        folder: openFolder,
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
                    moveEntry,
                });
                updateState({
                    dialog: undefined,
                });
            });
        }

        const requestedFolder = inputs.folder.split('/').filter(Boolean).join('/');
        /** The address may spell the folder in any letter case. */
        const openFolder =
            findPathSpelling({
                path: requestedFolder,
                paths: state.library?.folders || [],
            }) || requestedFolder;
        /** The folder that the list shows and takes drops for. Search results mix many folders. */
        const listFolder = state.search ? nothing : openFolder;
        const entries = state.library
            ? findEntries({
                  library: state.library,
                  folder: openFolder,
                  search: state.search,
              })
            : undefined;

        const selectedFile =
            state.selection?.folder === openFolder
                ? state.library?.documents.find(({id}) => id === state.selection?.fileId)
                : undefined;

        const readOnlyPaths = new Set(state.library?.readOnlyPaths);

        /** Wraps an item's own markup so that right clicking it opens the item's actions. */
        function renderWithContextMenu({
            entry: {path, storedFile},
            content,
        }: Readonly<{
            entry: Readonly<Entry>;
            content: HtmlInterpolation;
        }>) {
            const isReadOnly = readOnlyPaths.has(path);
            const readOnlyTooltip = isReadOnly
                ? tooltip(
                      storedFile
                          ? 'You can only change files that you own.'
                          : 'You can only change folders that you own and that hold only your files.',
                  )
                : nothing;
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
                        data-drop-folder=${findEntryDropFolder({
                            path,
                            storedFile,
                        })}
                        draggable=${!isReadOnly}
                        ${listen('dragstart', (event) => startMove(event, path))}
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
                        disabled: isReadOnly,
                    })}
                        ${readOnlyTooltip}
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
                        disabled: isReadOnly,
                    })}
                        ${readOnlyTooltip}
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
                        disabled: isReadOnly,
                    })}
                        ${readOnlyTooltip}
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

        /** A New menu item that creates a document of `extension`, or a folder without one. */
        function renderCreateItem({
            folder,
            extension,
            label,
            testIdPrefix,
        }: Readonly<
            {
                folder: string;
                label: string;
                testIdPrefix: string;
            } & PartialWithUndefined<{
                extension: DocumentExtension;
            }>
        >) {
            return html`
                <${ViraMenuItem.assign({
                    iconOverride: extension ? documentTypes[extension].icon : LucideFolderPlusIcon,
                })}
                    data-test-id="${testIdPrefix}-${extension ? extension.slice(1) : 'folder'}"
                    ${listen(ViraMenuItem.events.activate, () => {
                        openDialog({
                            type: extension ? DialogType.CreateDocument : DialogType.CreateFolder,
                            extension,
                            path: folder,
                            value: '',
                        });
                    })}
                >
                    ${label}
                </${ViraMenuItem}>
            `;
        }

        /**
         * Covers the background of a `new-menu-area` element so that right clicking it opens the
         * New menu for `folder`. It sits behind the entries rather than around them because each
         * entry has its own context menu, and both would open from one right click.
         */
        function renderNewMenu(folder: string) {
            return html`
                <${ViraMenuTrigger.assign({
                    trigger: PopoverTrigger.ContextMenu,
                    popoverAnchor: PopoverAnchor.Mouse,
                    useInsideFocus: true,
                })}
                    class="new-menu"
                    data-test-id="new-menu"
                >
                    <div slot=${ViraMenuTrigger.slotNames['vira-menu-trigger-trigger']}></div>
                    ${renderCreateItem({
                        folder,
                        label: 'New folder',
                        testIdPrefix: 'new-menu',
                    })}
                    <div class="menu-divider"></div>
                    ${getEnumValues(DocumentExtension).map((extension) => {
                        return renderCreateItem({
                            folder,
                            extension,
                            label: `New ${documentTypes[extension].label.toLowerCase()}`,
                            testIdPrefix: 'new-menu',
                        });
                    })}
                </${ViraMenuTrigger}>
            `;
        }

        function startMove(event: Readonly<DragEvent>, path: string) {
            /** Unlike `listen`, this still runs if a reload removes the dragged item from the list. */
            assertWrap
                .instanceOf(event.currentTarget, HTMLElement)
                .addEventListener('dragend', endDrag, {
                    once: true,
                });
            if (event.dataTransfer) {
                event.dataTransfer.effectAllowed = 'move';
                /** Older versions of Firefox only start a drag that carries data. */
                event.dataTransfer.setData('text/plain', findBaseName(path));
            }
            updateState({
                move: {
                    path,
                    folder: undefined,
                },
            });
        }

        /** The folder that dropping the dragged entry here moves it to, if it can move there. */
        function findMoveFolder(event: Readonly<DragEvent>) {
            const folder = assertWrap
                .instanceOf(event.target, Element)
                .closest<HTMLElement>('[data-drop-folder]')?.dataset.dropFolder;
            return state.move &&
                !state.isBusy &&
                folder != undefined &&
                folder !== findParentFolder(state.move.path) &&
                canMoveInto({
                    path: state.move.path,
                    folder,
                })
                ? folder
                : undefined;
        }

        function dragOver(event: Readonly<DragEvent>) {
            if (state.move) {
                const folder = findMoveFolder(event);
                if (folder != undefined) {
                    event.preventDefault();
                }
                if (folder !== state.move.folder) {
                    updateState({
                        move: {
                            ...state.move,
                            folder,
                        },
                    });
                }
            }
        }

        function leaveDropFolder() {
            updateState({
                isDraggingFiles: false,
                move: state.move && {
                    ...state.move,
                    folder: undefined,
                },
            });
        }

        function endDrag() {
            updateState({
                isDraggingFiles: false,
                move: undefined,
            });
        }

        async function dropMove(event: Readonly<DragEvent>) {
            event.preventDefault();
            const path = state.move?.path;
            const folder = findMoveFolder(event);
            endDrag();
            if (path && folder != undefined) {
                await runAction(async () => {
                    await moveEntry({
                        from: path,
                        to: findPathInFolder({
                            path,
                            folder,
                        }),
                    });
                });
            }
        }

        /** Dropping on a file moves into its folder, except among search results. */
        function findEntryDropFolder({path, storedFile}: Readonly<Entry>) {
            if (!storedFile) {
                return path;
            }
            return state.search ? nothing : findParentFolder(path);
        }

        function findDropClass(folder: string | typeof nothing) {
            return state.move?.folder === folder ? 'drop-target' : '';
        }

        function findEntryDropClass({path, storedFile}: Readonly<Entry>) {
            return storedFile ? '' : findDropClass(path);
        }

        /**
         * Browsers count clicks by where they land, so the second click of a double click can land
         * on an entry that just took the first one's place. Only a first click counts.
         */
        function isFirstClick({detail}: Readonly<MouseEvent>) {
            return detail <= 1;
        }

        /** Enter and Space fire a click that has no click count. */
        function isKeyPress({detail}: Readonly<MouseEvent>) {
            return !detail;
        }

        function selectFile({storedFile}: Readonly<Entry>) {
            updateState({
                selection: storedFile && {
                    fileId: storedFile.id,
                    folder: openFolder,
                },
            });
        }

        /** Keys have no double click, so pressing one on the selected file opens it. */
        function selectFileOrOpenFolder(event: Readonly<MouseEvent>, entry: Readonly<Entry>) {
            if (!isFirstClick(event)) {
                return;
            } else if (isKeyPress(event) && isSelected(entry)) {
                openSelectedFile(entry);
            } else if (entry.storedFile) {
                selectFile(entry);
            } else {
                goToFolder(entry.path);
            }
        }

        function openSelectedFile(entry: Readonly<Entry>) {
            if (selectedFile && isSelected(entry)) {
                openFile(selectedFile.id);
            }
        }

        function isSelected({storedFile}: Readonly<Entry>) {
            return !!storedFile && storedFile.id === selectedFile?.id;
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
            folder,
            entries,
            selected,
        }: Readonly<{
            /** The folder the column lists, or `nothing` for search results. */
            folder: string | typeof nothing;
            entries: ReadonlyArray<Readonly<Entry>>;
            selected: string | undefined;
        }>) {
            return html`
                <div
                    class="column new-menu-area ${findDropClass(folder)}"
                    data-drop-folder=${folder}
                >
                    ${renderNewMenu(folder === nothing ? openFolder : folder)}
                    ${entries.length
                        ? entries.map((entry) => {
                              return renderWithContextMenu({
                                  entry,
                                  content: html`
                                      <div
                                          class="column-item ${entry.path === selected ||
                                          isSelected(entry)
                                              ? 'selected'
                                              : ''} ${findEntryDropClass(entry)}"
                                          data-test-id=${findEntryTestId(entry)}
                                      >
                                          <button
                                              class="row-name"
                                              aria-pressed=${entry.storedFile
                                                  ? isSelected(entry)
                                                  : nothing}
                                              ${listen('click', (event) => {
                                                  return selectFileOrOpenFolder(event, entry);
                                              })}
                                              ${listen('dblclick', () => openSelectedFile(entry))}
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
                                class="row ${isSelected(entry)
                                    ? 'selected'
                                    : ''} ${findEntryDropClass(entry)}"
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
                                    aria-pressed=${entry.storedFile ? isSelected(entry) : nothing}
                                    ${listen('click', (event) => {
                                        if (isKeyPress(event)) {
                                            selectFileOrOpenFolder(event, entry);
                                        } else if (isFirstClick(event)) {
                                            selectFile(entry);
                                        }
                                    })}
                                    ${listen('dblclick', () => {
                                        if (entry.storedFile) {
                                            openSelectedFile(entry);
                                        } else {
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

        /** The space right of the last column, which creates in the open folder. */
        function renderColumnsEnd() {
            return html`
                <div class="list-area new-menu-area">${renderNewMenu(openFolder)}</div>
            `;
        }

        const viewRenderers: Record<
            ViewType,
            (entries: ReadonlyArray<Readonly<Entry>>) => HtmlInterpolation
        > = {
            [ViewType.Icons](entries) {
                return html`
                    <div class="icon-grid new-menu-area">
                        ${renderNewMenu(openFolder)}
                        ${entries.map((entry) => {
                            return renderWithContextMenu({
                                entry,
                                content: html`
                                    <div
                                        class="tile ${isSelected(entry)
                                            ? 'selected'
                                            : ''} ${findEntryDropClass(entry)}"
                                        data-test-id=${findEntryTestId(entry)}
                                    >
                                        <button
                                            class="tile-open"
                                            aria-pressed=${entry.storedFile
                                                ? isSelected(entry)
                                                : nothing}
                                            ${listen('click', (event) => {
                                                return selectFileOrOpenFolder(event, entry);
                                            })}
                                            ${listen('dblclick', () => openSelectedFile(entry))}
                                        >
                                            <${OfficeVirEntryPreview.assign({
                                                entry,
                                            })}></${OfficeVirEntryPreview}>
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
                return html`
                    <div class="list-area new-menu-area">
                        ${renderNewMenu(openFolder)}
                        ${renderListRows({
                            entries,
                            depth: 0,
                        })}
                    </div>
                `;
            },
            [ViewType.Columns](entries) {
                if (state.search || !state.library) {
                    return html`
                        <div class="columns">
                            ${renderColumn({
                                folder: nothing,
                                entries,
                                selected: undefined,
                            })}
                            ${renderColumnsEnd()}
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
                                folder: level,
                                entries: findEntries({
                                    library,
                                    folder: level,
                                    search: '',
                                }),
                                selected: levels[index + 1],
                            });
                        })}
                        ${renderColumnsEnd()}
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
                      <div class="list-area new-menu-area">
                          ${renderNewMenu(openFolder)}
                          <p class="empty">
                              ${state.search
                                  ? 'Nothing matches that search.'
                                  : 'This folder is empty. Create a document, or drop files here to upload them.'}
                          </p>
                      </div>
                  `
                : viewRenderers[state.view](entries);
        }

        function renderDialog(dialog: Readonly<Dialog>) {
            const folderOptions = [
                '',
                ...(state.library?.folders || [])
                    .filter((folder) => {
                        return (
                            !dialog.path ||
                            canMoveInto({
                                path: dialog.path,
                                folder,
                            })
                        );
                    })
                    .toSorted(),
            ].map((folder) => {
                return {
                    value: folder,
                    label: formatFolderLabel(folder),
                };
            });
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
        const folderPaths = openFolder
            ? [
                  ...listParentFolders(openFolder),
                  openFolder,
              ]
            : [];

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
                    <a
                        class="user"
                        href=${AppRoute.Settings}
                        aria-label="Settings"
                        data-test-id="account"
                        ${tooltip(`${inputs.userName}: settings`)}
                    >
                        ${inputs.userName.slice(0, 1).toUpperCase()}
                    </a>
                </div>
            </header>
            <nav
                class="breadcrumbs"
                aria-label="Folder"
                ${listen('dragover', dragOver)}
                ${listen('dragleave', leaveDropFolder)}
                ${listen('drop', dropMove)}
            >
                <button
                    class=${findDropClass('')}
                    data-drop-folder=""
                    data-test-id="root-folder"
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
                            class=${findDropClass(folderPath)}
                            data-drop-folder=${folderPath}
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
                        return renderCreateItem({
                            folder: openFolder,
                            extension,
                            label: documentTypes[extension].label,
                            testIdPrefix: 'create',
                        });
                    })}
                    <div class="menu-divider"></div>
                    ${renderCreateItem({
                        folder: openFolder,
                        label: 'Folder',
                        testIdPrefix: 'create',
                    })}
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
                class="browser"
                ${listen('dragover', (event) => {
                    if (state.move) {
                        dragOver(event);
                        return;
                    }
                    event.preventDefault();
                    if (!state.isDraggingFiles) {
                        updateState({
                            isDraggingFiles: true,
                        });
                    }
                })}
                ${listen('dragleave', leaveDropFolder)}
                ${listen('drop', async (event) => {
                    if (state.move) {
                        await dropMove(event);
                        return;
                    }
                    event.preventDefault();
                    updateState({
                        isDraggingFiles: false,
                    });
                    await upload([...(event.dataTransfer?.files || [])]);
                })}
            >
                <div
                    class="list ${state.isDraggingFiles ? 'dragging' : ''} ${findDropClass(
                        listFolder,
                    )}"
                    data-drop-folder=${listFolder}
                >
                    ${renderList()}
                </div>
                <${OfficeVirFileDetails.assign({
                    file: selectedFile,
                })}></${OfficeVirFileDetails}>
            </div>
            ${state.dialog ? renderDialog(state.dialog) : nothing}
        `;
    },
});
