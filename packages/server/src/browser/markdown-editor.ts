// cspell:words collab keymap
import {check} from '@augment-vir/assert';
import {
    awaitedBlockingMap,
    createArray,
    extractErrorMessage,
    removeDuplicates,
} from '@augment-vir/common';
import {markdown} from '@codemirror/lang-markdown';
import {Compartment, EditorSelection, EditorState} from '@codemirror/state';
import {keymap} from '@codemirror/view';
import {basicSetup, EditorView} from 'codemirror';
import {marked} from 'marked';
import {buildUrl} from 'url-vir';
import {viraTheme} from 'vira';
import {yCollab, yUndoManagerKeymap} from 'y-codemirror.next';
import {readAuthMessage} from 'y-protocols/auth.js';
import {messageAuth, WebsocketProvider} from 'y-websocket';
import {Doc, UndoManager} from 'yjs';
import {buildImageUrl, buildLinkReference} from '../markdown-links.js';
import {markdownSocketRoute, markdownTextName} from '../markdown-socket-route.js';
import {SaveRefusal, saveRefusals} from '../save-refusal.js';
import {findImageContentType} from '../server/document-formats.js';
import {findBaseName, findParentFolder, uploadImage} from './library-client.js';
import {downloadMarkdownPdf} from './markdown-pdf.js';
import {OfficeVirEditorBar, pickUserColor} from './office-vir-editor-bar.element.js';
import {pickImage} from './office-vir-image-picker.element.js';

const root = document.querySelector<HTMLElement>('#editor');
const documentName = root?.dataset.name || '';
if (!documentName || !root?.dataset.user || !root.dataset.fileId) {
    throw new Error('The markdown editor page is missing its document name, file id, or user.');
}
const userName = root.dataset.user;

/**
 * The server ignores every change from a user who may not edit the document. It can turn read-only
 * while it is open.
 */
function isReadOnly() {
    return root?.dataset.readOnly != undefined;
}

const doc = new Doc();
const text = doc.getText(markdownTextName);
const provider = new WebsocketProvider(
    buildUrl(location.origin, {
        protocol: location.protocol === 'https:' ? 'wss' : 'ws',
        pathname: markdownSocketRoute.directory,
    }).href,
    markdownSocketRoute.room,
    doc,
    {
        /** Y-websocket's broadcast channel ignores the query that identifies the file. */
        disableBc: true,
        params: {
            name: documentName,
            fileId: root.dataset.fileId,
        },
    },
);
provider.messageHandlers[messageAuth] = (_encoder, decoder) => {
    readAuthMessage(decoder, doc, (_doc, reason: string) => {
        stopEditing(check.isEnumValue(reason, SaveRefusal) ? reason : SaveRefusal.NoPermission);
    });
};
provider.awareness.setLocalStateField('user', {
    name: userName,
    ...pickUserColor(userName),
});

const preview = document.createElement('iframe');
preview.id = 'preview';
preview.hidden = true;
/**
 * The markdown can hold any HTML, written by any user. Without `allow-scripts` none of it runs,
 * while `allow-same-origin` still lets this page write into the frame. Its content security policy
 * lets it load nothing but images from this server and `data:` images, so opening a document never
 * tells another site who read it: `updatePreview` points every other image at this server, and
 * anything else that would load, such as a stylesheet or a video, is refused.
 */
preview.sandbox.add('allow-same-origin', 'allow-popups', 'allow-popups-to-escape-sandbox');
preview.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${location.origin} data:; style-src 'unsafe-inline'"><base target="_blank"><style>
:root {color-scheme: light dark;}
body {margin: 0; padding: 8px 24px; font-family: ui-sans-serif, system-ui, sans-serif; overflow-wrap: anywhere;}
pre, code {font-family: ui-monospace, monospace; background-color: color-mix(in srgb, CanvasText 8%, transparent); border-radius: 4px;}
code {padding: 1px 4px;}
pre {padding: 12px; overflow-x: auto;}
pre code {padding: 0; background-color: transparent;}
blockquote {margin-left: 0; padding-left: 12px; border-left: 4px solid color-mix(in srgb, CanvasText 25%, transparent); color: color-mix(in srgb, CanvasText 70%, transparent);}
table {border-collapse: collapse;}
th, td {padding: 4px 8px; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent);}
img {max-width: 100%;}
</style></head><body></body></html>`;
function updatePreview() {
    if (!preview.hidden && preview.contentDocument) {
        /** Nothing loads from inside a template, so no image is requested at its original address. */
        const template = document.createElement('template');
        template.innerHTML = marked.parse(text.toJSON(), {
            async: false,
        });
        template.content.querySelectorAll('img').forEach((image) => {
            image.setAttribute(
                'src',
                buildImageUrl({
                    source: image.getAttribute('src') || '',
                    documentName,
                }),
            );
        });
        preview.contentDocument.body.replaceChildren(template.content);
    }
}
preview.addEventListener('load', updatePreview);
text.observe(updatePreview);
root.after(preview);

const undoManager = new UndoManager(text);
const bar = new OfficeVirEditorBar();
const fileName = findBaseName(documentName);
function updateBar() {
    bar.assignInputs({
        fileName,
        userName,
        canUndo: undoManager.canUndo(),
        canRedo: undoManager.canRedo(),
        isPreviewOpen: !preview.hidden,
        isReadOnly: isReadOnly(),
        userNames: removeDuplicates(
            [...provider.awareness.getStates().values()]
                .map((state) => {
                    return check.isString(state.user?.name) ? state.user.name : undefined;
                })
                .filter(check.isTruthy),
        ),
    });
}
undoManager.on('stack-item-added', updateBar);
undoManager.on('stack-item-popped', updateBar);
updateBar();
bar.addEventListener(OfficeVirEditorBar.events.undo.type, () => {
    undoManager.undo();
    editor.focus();
});
bar.addEventListener(OfficeVirEditorBar.events.redo.type, () => {
    undoManager.redo();
    editor.focus();
});
bar.addEventListener(OfficeVirEditorBar.events.downloadMarkdown.type, () => {
    const link = document.createElement('a');
    link.download = fileName;
    link.href = URL.createObjectURL(
        new Blob([text.toJSON()], {
            type: 'text/markdown',
        }),
    );
    link.click();
    URL.revokeObjectURL(link.href);
});
bar.addEventListener(OfficeVirEditorBar.events.format.type, (event) => {
    if (!(event instanceof OfficeVirEditorBar.events.format)) {
        return;
    }
    const {detail} = event;
    const {from, to} = editor.state.selection.main;
    undoManager.stopCapturing();
    if ('prefix' in detail) {
        const first = editor.state.doc.lineAt(from);
        const last = editor.state.doc.lineAt(Math.max(from, to - 1));
        const changes = createArray(last.number - first.number + 1, (index) => {
            const line = editor.state.doc.line(first.number + index);
            const marker = detail.heading ? line.text.match(/^#{1,6} +/u)?.[0] : undefined;
            return {
                from: line.from,
                to: line.from + (marker?.length || 0),
                insert: detail.prefix,
            };
        });
        const changeSet = editor.state.changes(changes);
        editor.dispatch({
            changes: changeSet,
            selection: EditorSelection.cursor(changeSet.mapPos(to, 1)),
        });
    } else {
        const cursor = from + detail.before.length;
        editor.dispatch({
            changes: {
                from,
                to,
                insert: detail.before + editor.state.sliceDoc(from, to) + detail.after,
            },
            selection: EditorSelection.range(cursor, cursor + to - from),
        });
    }
    undoManager.stopCapturing();
    editor.focus();
});
/** Writes the markdown that shows each of the documents folder's images `imageNames`. */
function insertImages(imageNames: ReadonlyArray<string>) {
    const {from, to} = editor.state.selection.main;
    const insert = imageNames
        .map((imageName) => {
            return `![](${buildLinkReference({
                linkedName: imageName,
                documentName,
            })})`;
        })
        .join('\n\n');
    editor.dispatch({
        changes: {
            from,
            to,
            insert,
        },
        selection: EditorSelection.cursor(from + insert.length),
    });
    editor.focus();
}
/**
 * Stores the images among `files` beside the document and inserts them. Gives whether there were
 * any, which is when the paste or drop that brought them must not also insert them as text.
 */
function insertImageFiles(files: FileList | undefined) {
    if (isReadOnly()) {
        return false;
    }
    const images = [...(files || [])].filter((file) => findImageContentType(file.name));
    if (images.length) {
        void uploadAndInsertImages(images);
    }
    return !!images.length;
}
async function uploadAndInsertImages(images: ReadonlyArray<File>) {
    try {
        insertImages(
            await awaitedBlockingMap(images, async (file) => {
                return await uploadImage({
                    file,
                    folder: findParentFolder(documentName),
                });
            }),
        );
    } catch (error) {
        globalThis.alert(extractErrorMessage(error));
    }
}
bar.addEventListener(OfficeVirEditorBar.events.pickImage.type, async () => {
    const imageName = await pickImage(findParentFolder(documentName));
    if (imageName) {
        insertImages([
            imageName,
        ]);
    }
});
bar.addEventListener(OfficeVirEditorBar.events.togglePreview.type, () => {
    preview.hidden = !preview.hidden;
    updatePreview();
    updateBar();
});
bar.addEventListener(OfficeVirEditorBar.events.downloadPdf.type, async () => {
    try {
        await downloadMarkdownPdf({
            fileName,
            documentName,
            content: text.toJSON(),
        });
    } catch (error) {
        globalThis.alert(extractErrorMessage(error));
    }
});
document.body.prepend(bar);
provider.awareness.on('change', updateBar);
/** Edits made while disconnected are only in this tab until the provider reconnects. */
window.addEventListener('beforeunload', (event) => {
    if (!provider.synced) {
        event.preventDefault();
    }
});

const foreground = String(viraTheme.colors['theme-default'].foreground.value);
const raisedBackground = String(
    viraTheme.colors['vira-grey-behind-bg-lowest-contrast'].background.value,
);
const readOnlyExtensions = [
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    /** Text that can't be edited can't have focus without this, so no key would reach the editor. */
    EditorView.contentAttributes.of({
        tabindex: '0',
    }),
];
const editingLock = new Compartment();
/** CodeMirror draws the selection behind the text, so an opaque line highlight would hide it. */
const activeLineBackground = `color-mix(in srgb, ${foreground} 6%, transparent)`;
const editor = new EditorView({
    parent: root,
    doc: text.toJSON(),
    extensions: [
        keymap.of(yUndoManagerKeymap),
        basicSetup,
        EditorView.domEventHandlers({
            paste(event) {
                return insertImageFiles(event.clipboardData?.files);
            },
            drop(event) {
                return insertImageFiles(event.dataTransfer?.files);
            },
        }),
        editingLock.of(isReadOnly() ? readOnlyExtensions : []),
        EditorView.lineWrapping,
        /** CodeMirror's own theme is light only, so this follows the bar's light or dark colors. */
        EditorView.theme({
            '&': {
                height: '100%',
                backgroundColor: String(viraTheme.colors['theme-default'].background.value),
                color: foreground,
            },
            '.cm-content': {
                caretColor: foreground,
            },
            '.cm-cursor': {
                borderLeftColor: foreground,
            },
            '.cm-gutters': {
                backgroundColor: raisedBackground,
                color: String(
                    viraTheme.colors['vira-grey-foreground-placeholder'].foreground.value,
                ),
                borderColor: String(
                    viraTheme.colors['vira-grey-foreground-decoration'].foreground.value,
                ),
            },
            '.cm-activeLine, .cm-activeLineGutter': {
                backgroundColor: activeLineBackground,
            },
            /** As specific as CodeMirror's own selection color, which only suits dark text. */
            '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
                {
                    backgroundColor: 'color-mix(in srgb, #4575df 40%, transparent)',
                },
            /** `basicSetup` marks every other copy of the selected text, which looks selected too. */
            '.cm-selectionMatch': {
                backgroundColor: 'transparent',
            },
        }),
        markdown(),
        yCollab(text, provider.awareness, {
            undoManager,
        }),
    ],
});
editor.focus();

/**
 * Stops an editor that the server refuses to save. It disconnects, since its text can no longer
 * merge with the server's, but keeps the text so that the user can still download it.
 */
function stopEditing(refusal: SaveRefusal) {
    if (isReadOnly() && saveRefusals[refusal].isViewable) {
        return;
    }
    provider.disconnect();
    if (root) {
        root.dataset.readOnly = '';
    }
    editor.dispatch({
        effects: editingLock.reconfigure(readOnlyExtensions),
    });
    updateBar();
    globalThis.alert(saveRefusals[refusal].message);
}
