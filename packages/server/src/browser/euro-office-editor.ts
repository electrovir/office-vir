// cspell:word fontrender
import {assertWrap} from '@augment-vir/assert';
import {extractErrorMessage, HttpMethod} from '@augment-vir/common';
import {assertWrapValidShape, defineShape, enumShape} from 'object-shape-tester';
import {
    ImageInsertCommand,
    type imageInsertRequestShape,
    imageInsertShape,
} from '../library-api.js';
import {AppRoute} from '../server/app-route.js';
import {buildRoute, findParentFolder, sendRequest} from './library-client.js';
import {pickImage} from './office-vir-image-picker.element.js';
import {OfficeVirUserMenu} from './office-vir-user-menu.element.js';

/** Defined by Euro-Office's `api.js`, which the editor page loads before this script. */
declare const DocsAPI: {
    DocEditor: new (
        placeholderId: string,
        config: unknown,
    ) => {
        insertImage(insert: typeof imageInsertShape.runtimeType): void;
    };
};

const insertImageEventShape = defineShape({
    data: {
        c: enumShape(ImageInsertCommand),
    },
});

const root = document.querySelector<HTMLElement>('#editor');
const documentName = root?.dataset.name;
if (!documentName || !root.dataset.config || !root.dataset.user) {
    throw new Error('The editor page is missing its document name, config, or user.');
}

/** The frame that `DocsAPI.DocEditor` replaces `#editor` with. */
function findEditorFrame() {
    return document.querySelector<HTMLIFrameElement>('iframe[name=frameEditor]');
}

/**
 * Sits on top of Euro-Office's avatar for the current user, which does nothing when clicked, so
 * that clicking it opens the same menu as every other page's avatar.
 */
const userMenu = new OfficeVirUserMenu();
userMenu.assignInputs({
    userName: root.dataset.user,
    isInvisible: true,
});
userMenu.style.position = 'fixed';
function coverAvatar() {
    const frame = findEditorFrame();
    const avatar = frame?.contentDocument?.querySelector('.btn-current-user');
    if (!frame || !avatar) {
        userMenu.remove();
        return;
    }
    const frameRect = frame.getBoundingClientRect();
    const avatarRect = avatar.getBoundingClientRect();
    userMenu.style.left = `${frameRect.left + avatarRect.left}px`;
    userMenu.style.top = `${frameRect.top + avatarRect.top}px`;
    userMenu.style.setProperty('--avatar-size', `${avatarRect.width}px`);
    document.body.append(userMenu);
}
globalThis.addEventListener('resize', coverAvatar);

/**
 * Euro-Office hints fonts by default, which distorts small bold text. It has no config option for
 * that. Each of its editors reads the user's choice from one of these keys instead, where `1` is
 * its "as OS X" setting, no hinting.
 */
[
    'de-settings-fontrender',
    'pe-settings-fontrender',
    'sse-settings-fontrender',
].forEach((key) => {
    if (globalThis.localStorage.getItem(key) == undefined) {
        globalThis.localStorage.setItem(key, '1');
    }
});

const editor = new DocsAPI.DocEditor(root.id, {
    ...assertWrap.isObject(JSON.parse(root.dataset.config)),
    events: {
        onDocumentReady: coverAvatar,
        /**
         * Having this handler is what adds "Image from Storage" to the editors' image menus. They
         * fire it when the user picks that.
         */
        async onRequestInsertImage(event: unknown) {
            const imageName = await pickImage(findParentFolder(documentName));
            if (!imageName) {
                return;
            }
            try {
                editor.insertImage(
                    assertWrapValidShape(
                        await (
                            await sendRequest(buildRoute(AppRoute.ImageInsert), {
                                method: HttpMethod.Post,
                                headers: {
                                    'content-type': 'application/json',
                                },
                                body: JSON.stringify({
                                    name: imageName,
                                    command: assertWrapValidShape(event, insertImageEventShape).data
                                        .c,
                                } satisfies typeof imageInsertRequestShape.runtimeType),
                            })
                        ).json(),
                        imageInsertShape,
                    ),
                );
            } catch (error) {
                globalThis.alert(extractErrorMessage(error));
            }
        },
    },
});

/**
 * Euro-Office's header logo always opens its `customization.logo.url` with `window.open`, in a new
 * tab. Its frame shares this page's origin, so this sends that one link to this tab instead.
 */
const frame = findEditorFrame();
frame?.addEventListener('load', () => {
    const frameWindow = frame.contentWindow;
    if (!frameWindow) {
        return;
    }
    const openInFrame = frameWindow.open.bind(frameWindow);
    frameWindow.open = (url, ...rest) => {
        if (url !== AppRoute.List) {
            return openInFrame(url, ...rest);
        }
        location.href = url;
        return null;
    };
});
