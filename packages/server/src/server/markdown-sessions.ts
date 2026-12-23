// cspell:word nodebuffer
import {check} from '@augment-vir/assert';
import {log} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {createDecoder, peekVarUint, readVarUint, readVarUint8Array} from 'lib0/decoding.js';
import {simpleDiffString} from 'lib0/diff.js';
import {createEncoder, toUint8Array, writeVarUint, writeVarUint8Array} from 'lib0/encoding.js';
import {createHash} from 'node:crypto';
import {mkdir, readFile, rename, rm, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {hasErrorCode} from 'office-vir';
import type {RawData, WebSocket} from 'ws';
import {writePermissionDenied} from 'y-protocols/auth.js';
import {
    applyAwarenessUpdate,
    Awareness,
    encodeAwarenessUpdate,
    removeAwarenessStates,
} from 'y-protocols/awareness.js';
import {
    messageYjsSyncStep1,
    readSyncMessage,
    writeSyncStep1,
    writeUpdate,
} from 'y-protocols/sync.js';
import {applyUpdate, Doc, encodeStateAsUpdate} from 'yjs';
import {DataEntry} from '../file-paths.js';
import type {TextEdit} from '../markdown-links.js';
import {markdownTextName} from '../markdown-socket-route.js';
import {SaveRefusal} from '../save-refusal.js';
import {toPathKey} from '../util/path-key.js';
import {PathMap} from '../util/path-map.js';
import {replaceFile} from '../util/replace-file.js';
import {findSaveRefusal} from './file-permissions.js';
import type {FileRecords} from './file-records.js';
import {readRequestedPath} from './requested-paths.js';

/** The first number of every message in the Yjs WebSocket protocol, which `y-websocket` also uses. */
export enum MarkdownMessageType {
    Sync = 0,
    Awareness = 1,
    /** Tells an editor why it can't save. Only the server sends it. */
    Auth = 2,
}

/** A document someone has open. It lives only while at least one editor is connected. */
type OpenMarkdown = {
    /** The id of the file it was opened from. Another file can take its name meanwhile. */
    fileId: string;
    doc: Doc;
    awareness: Awareness;
    /** Each connected editor's user, and the awareness client ids it controls. */
    sockets: Map<WebSocket, {userName: string; clientIds: Set<number>}>;
    /** Resolves once the file's text is in `doc`. */
    loaded: Promise<void>;
    hasUnsavedChanges: boolean;
    /** The users whose edits are among the unsaved changes. */
    unsavedEditors: Set<string>;
    saveTimer: NodeJS.Timeout | undefined;
    /** Every write waits for the one before it, so an older text can't land after a newer one. */
    lastSave: Promise<void>;
};

function sendMessage(socket: WebSocket, message: Uint8Array) {
    /** A socket that is still connecting or already closing can't take it, and doesn't need it. */
    if (socket.readyState === socket.OPEN) {
        socket.send(message);
    }
}

export function buildMessage(
    type: MarkdownMessageType,
    write: (encoder: ReturnType<typeof createEncoder>) => void,
) {
    const encoder = createEncoder();
    writeVarUint(encoder, type);
    write(encoder);
    return toUint8Array(encoder);
}

function buildAwarenessMessage(awareness: Awareness, clientIds: ReadonlyArray<number>) {
    return buildMessage(MarkdownMessageType.Awareness, (encoder) => {
        writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, [...clientIds]));
    });
}

function sendRefusal(socket: WebSocket, refusal: SaveRefusal) {
    sendMessage(
        socket,
        buildMessage(MarkdownMessageType.Auth, (encoder) => {
            writePermissionDenied(encoder, refusal);
        }),
    );
}

/** Tells the editor behind `socket` why it can't have its markdown file open, and disconnects it. */
export function refuseMarkdownSocket(socket: WebSocket, refusal: SaveRefusal) {
    sendRefusal(socket, refusal);
    socket.close();
}

function broadcast(open: OpenMarkdown, message: Uint8Array) {
    open.sockets.forEach((_editor, socket) => {
        sendMessage(socket, message);
    });
}

const messageHandlers: Record<
    MarkdownMessageType,
    (
        params: Readonly<{
            decoder: ReturnType<typeof createDecoder>;
            open: OpenMarkdown;
            socket: WebSocket;
            isReadOnly: boolean;
        }>,
    ) => void
> = {
    [MarkdownMessageType.Sync]({decoder, open, socket, isReadOnly}) {
        /** The first step only asks for the document. Every other one holds edits to it. */
        if (isReadOnly && peekVarUint(decoder) !== messageYjsSyncStep1) {
            return;
        }
        const reply = buildMessage(MarkdownMessageType.Sync, (encoder) => {
            readSyncMessage(decoder, encoder, open.doc, socket);
        });
        /** Only the message type is in it when the message needed no reply. */
        if (reply.byteLength > 1) {
            sendMessage(socket, reply);
        }
    },
    [MarkdownMessageType.Awareness]({decoder, open, socket}) {
        applyAwarenessUpdate(open.awareness, readVarUint8Array(decoder), socket);
    },
    [MarkdownMessageType.Auth]() {},
};

/**
 * Keeps one `Y.Doc` per open markdown file and syncs it with every connected editor over the
 * standard Yjs sync and awareness protocol. The file is read when the first editor connects, and
 * written back while editing and when the last editor leaves.
 *
 * Each file's Yjs history is saved in `dataDir` beside the text and reopened with it. Yjs merges an
 * editor that reconnects with whatever the server has, so a copy rebuilt from the text alone would
 * double the text of every editor that still held the old one.
 */
export function createMarkdownSessions({
    documentsDir,
    dataDir,
    fileRecords,
}: Readonly<{documentsDir: string; dataDir: string; fileRecords: FileRecords}>) {
    const openDocuments = new PathMap<OpenMarkdown>();
    const historyDir = join(dataDir, DataEntry.MarkdownHistory);

    function buildHistoryPath(name: string) {
        return join(
            historyDir,
            `${createHash('sha256').update(toPathKey(name)).digest('hex')}.yjs`,
        );
    }

    function scheduleSave(name: string, open: OpenMarkdown) {
        clearTimeout(open.saveTimer);
        open.saveTimer = setTimeout(
            () => {
                void save(name, open);
            },
            convertDuration(
                {
                    seconds: 1,
                },
                {
                    milliseconds: true,
                },
            ).milliseconds,
        );
    }

    /** Closes `name` without saving it, and disconnects its editors because of `refusal`. */
    function discard({
        name,
        open,
        refusal,
    }: Readonly<{name: string; open: OpenMarkdown; refusal: SaveRefusal}>) {
        clearTimeout(open.saveTimer);
        openDocuments.delete(name);
        open.sockets.forEach((_editor, socket) => {
            refuseMarkdownSocket(socket, refusal);
        });
        open.awareness.destroy();
        open.doc.destroy();
    }

    /**
     * Writes `name`'s unsaved edits, then closes it when no editor is left. A failed write keeps it
     * open and tries again later, since the edits are nowhere else once its editors are gone. Edits
     * that may not be saved are discarded.
     */
    async function save(name: string, open: OpenMarkdown) {
        clearTimeout(open.saveTimer);
        open.saveTimer = undefined;
        open.lastSave = open.lastSave.then(async () => {
            if (!open.hasUnsavedChanges || openDocuments.get(name) !== open) {
                return;
            }
            open.hasUnsavedChanges = false;
            const unsavedEditors = [...open.unsavedEditors];
            open.unsavedEditors.clear();
            const text = open.doc.getText(markdownTextName).toJSON();
            const history = encodeStateAsUpdate(open.doc);
            try {
                /**
                 * The letter case of its name may have changed on disk since it was opened. While
                 * the opened spelling is still there, another one is a different file.
                 */
                const path = await stat(join(documentsDir, name)).then(
                    () => name,
                    async () => {
                        return await readRequestedPath({
                            documentsDir,
                            rawPath: name,
                        });
                    },
                );
                const refusal = await findSaveRefusal({
                    path,
                    fileId: open.fileId,
                    editorNames: unsavedEditors.length
                        ? [
                              ...unsavedEditors,
                              ...[...open.sockets.values()].map(({userName}) => userName),
                          ]
                        : undefined,
                    dataDir,
                    documentsDir,
                    fileRecords,
                });
                if (refusal) {
                    discard({
                        name,
                        open,
                        refusal,
                    });
                    return;
                }
                await mkdir(historyDir, {
                    recursive: true,
                });
                /**
                 * History first: when only it lands, reopening undoes the edits the file lacks.
                 * Text first would leave a history older than the file, so reopening would add the
                 * file's newer text as new edits that duplicate the ones editors still hold.
                 */
                await replaceFile({
                    filePath: buildHistoryPath(name),
                    contents: history,
                });
                await replaceFile({
                    filePath: join(documentsDir, path),
                    contents: text,
                });
            } catch (error) {
                open.hasUnsavedChanges = true;
                unsavedEditors.forEach((userName) => open.unsavedEditors.add(userName));
                scheduleSave(name, open);
                log.error(error);
            }
        });
        await open.lastSave;
        /** An editor may have connected, or edited and left, while the file was being written. */
        if (!open.sockets.size && !open.hasUnsavedChanges && openDocuments.get(name) === open) {
            openDocuments.delete(name);
            open.awareness.destroy();
            open.doc.destroy();
        }
    }

    function createOpenMarkdown({name, fileId}: Readonly<{name: string; fileId: string}>) {
        const doc = new Doc();
        const awareness = new Awareness(doc);
        /** Editors send their own presence, so the server has none. */
        awareness.setLocalState(null);
        const open: OpenMarkdown = {
            fileId,
            doc,
            awareness,
            sockets: new Map(),
            loaded: Promise.resolve(),
            hasUnsavedChanges: false,
            unsavedEditors: new Set(),
            saveTimer: undefined,
            lastSave: Promise.resolve(),
        };
        open.loaded = Promise.all([
            readFile(join(documentsDir, name), 'utf8'),
            readFile(buildHistoryPath(name)).catch(() => undefined),
        ]).then(
            ([
                fileText,
                history,
            ]) => {
                if (history) {
                    applyUpdate(doc, history);
                }
                doc.on('update', (update: Uint8Array, origin: WebSocket | undefined) => {
                    broadcast(
                        open,
                        buildMessage(MarkdownMessageType.Sync, (encoder) => {
                            writeUpdate(encoder, update);
                        }),
                    );
                    open.hasUnsavedChanges = true;
                    const editor = origin && open.sockets.get(origin);
                    if (editor) {
                        open.unsavedEditors.add(editor.userName);
                    }
                    scheduleSave(name, open);
                });
                /** After the listener, so a first open saves the history even when nobody edits. */
                const text = doc.getText(markdownTextName);
                /** Only the difference, when the file changed outside the editor. */
                const change = simpleDiffString(text.toJSON(), fileText);
                text.delete(change.index, change.remove);
                text.insert(change.index, change.insert);
            },
        );
        awareness.on(
            'update',
            (
                {
                    added,
                    updated,
                    removed,
                }: Readonly<{added: number[]; updated: number[]; removed: number[]}>,
                origin: WebSocket | 'local' | undefined,
            ) => {
                const controlledIds =
                    origin && origin !== 'local' ? open.sockets.get(origin)?.clientIds : undefined;
                added.forEach((clientId) => controlledIds?.add(clientId));
                removed.forEach((clientId) => controlledIds?.delete(clientId));
                broadcast(
                    open,
                    buildAwarenessMessage(awareness, [
                        ...added,
                        ...updated,
                        ...removed,
                    ]),
                );
            },
        );
        return open;
    }

    async function handleMessage({
        open,
        socket,
        data,
        isReadOnly,
    }: Readonly<{
        open: OpenMarkdown;
        socket: WebSocket;
        data: RawData;
        isReadOnly: boolean;
    }>) {
        await open.loaded;
        if (!Buffer.isBuffer(data)) {
            throw new TypeError('Expected a binary message.');
        }
        const decoder = createDecoder(data);
        const type = readVarUint(decoder);
        if (check.isEnumValue(type, MarkdownMessageType)) {
            messageHandlers[type]({
                decoder,
                open,
                socket,
                isReadOnly,
            });
        }
    }

    async function disconnect({
        name,
        open,
        socket,
    }: Readonly<{name: string; open: OpenMarkdown; socket: WebSocket}>) {
        const controlledIds = open.sockets.get(socket)?.clientIds;
        open.sockets.delete(socket);
        if (controlledIds) {
            removeAwarenessStates(open.awareness, [...controlledIds], undefined);
        }
        if (open.sockets.size) {
            return;
        }
        await save(name, open);
    }

    return {
        /** Writes every open file's unsaved edits now, without waiting for its next save. */
        async flush() {
            await Promise.all(
                [...openDocuments].map(
                    ([
                        name,
                        open,
                    ]) => save(name, open),
                ),
            );
        },
        hasOpenDocuments() {
            return openDocuments.size > 0;
        },
        /**
         * Each open markdown file's name and the users connected to it. A file stays open while its
         * last edits are written, with no users.
         */
        listOpenDocuments() {
            return [...openDocuments].map(
                ([
                    name,
                    open,
                ]) => {
                    return {
                        name,
                        userNames: [...open.sockets.values()].map((socket) => socket.userName),
                    };
                },
            );
        },
        /**
         * Moves the saved Yjs history of the markdown file `from` to its new name `to`, so that an
         * editor which still holds the file from before the move merges with it if it moves back.
         */
        async moveHistory({from, to}: Readonly<{from: string; to: string}>) {
            try {
                await rename(buildHistoryPath(from), buildHistoryPath(to));
            } catch (error) {
                /** A file that was never opened has no history. */
                if (!hasErrorCode(error, 'ENOENT')) {
                    throw error;
                }
            }
        },
        /** Deletes the saved Yjs history of the markdown file `name`, which is gone. */
        async forgetHistory(name: string) {
            await rm(buildHistoryPath(name), {
                force: true,
            });
        },
        /**
         * Applies the edits that `findEdits` returns for the open copy of the markdown file `name`,
         * ordered last one first, and sends them to its editors like any editor's change. Returns
         * `false`, without calling `findEdits`, when the file is not open.
         */
        async edit(name: string, findEdits: (text: string) => ReadonlyArray<Readonly<TextEdit>>) {
            const open = openDocuments.get(name);
            if (!open) {
                return false;
            }
            await open.loaded;
            const text = open.doc.getText(markdownTextName);
            open.doc.transact(() => {
                findEdits(text.toJSON()).forEach(({index, remove, insert}) => {
                    text.delete(index, remove);
                    text.insert(index, insert);
                });
            });
            return true;
        },
        /**
         * Joins `socket` to the open copy of the markdown file `name`, opening it first if needed.
         * A read-only socket sees every change and has its own ignored.
         */
        connect({
            name,
            fileId,
            socket,
            userName,
            isReadOnly,
        }: Readonly<{
            name: string;
            fileId: string;
            socket: WebSocket;
            userName: string;
            isReadOnly: boolean;
        }>) {
            const alreadyOpen = openDocuments.get(name);
            if (alreadyOpen && alreadyOpen.fileId !== fileId) {
                discard({
                    name,
                    open: alreadyOpen,
                    refusal: SaveRefusal.FileGone,
                });
            }
            const open =
                openDocuments.get(name) ||
                createOpenMarkdown({
                    name,
                    fileId,
                });
            openDocuments.set(name, open);
            if (isReadOnly) {
                /** Its page may have been opened while its user could still edit the file. */
                sendRefusal(socket, SaveRefusal.NoPermission);
            }
            open.sockets.set(socket, {
                userName,
                clientIds: new Set(),
            });
            socket.binaryType = 'nodebuffer';
            socket.on('message', (data) => {
                handleMessage({
                    open,
                    socket,
                    data,
                    isReadOnly,
                }).catch((error: unknown) => {
                    log.error(error);
                    socket.close();
                });
            });
            /** Without a listener, `ws` reporting a bad or oversize frame would crash the process. */
            socket.on('error', (error) => {
                log.error(error);
            });
            socket.on('close', () => {
                disconnect({
                    name,
                    open,
                    socket,
                }).catch((error: unknown) => {
                    log.error(error);
                });
            });
            open.loaded
                .then(() => {
                    sendMessage(
                        socket,
                        buildMessage(MarkdownMessageType.Sync, (encoder) => {
                            writeSyncStep1(encoder, open.doc);
                        }),
                    );
                    const states = open.awareness.getStates();
                    if (states.size) {
                        sendMessage(
                            socket,
                            buildAwarenessMessage(open.awareness, [...states.keys()]),
                        );
                    }
                })
                .catch((error: unknown) => {
                    log.error(error);
                    socket.close();
                });
        },
    };
}

export type MarkdownSessions = ReturnType<typeof createMarkdownSessions>;
