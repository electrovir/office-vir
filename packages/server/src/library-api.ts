import {defineShape, enumShape} from 'object-shape-tester';

/**
 * What `AppRoute.Library` answers: every folder, and every supported document and image, inside the
 * documents folder, as paths relative to it such as `taxes/2026.xlsx`.
 */
export const libraryShape = defineShape({
    folders: [
        '',
    ],
    documents: [
        {
            /** Stays the same when the file is renamed or moved. */
            id: '',
            name: '',
            size: {
                bytes: 0,
            },
            /** Milliseconds since the Unix epoch. */
            createdAt: 0,
            /** Milliseconds since the Unix epoch. */
            modifiedAt: 0,
            ownerName: '',
            /** Who has it open in an editor right now. */
            userNames: [
                '',
            ],
        },
    ],
    /** The folders and documents that the user asking may open but not change. */
    readOnlyPaths: [
        '',
    ],
});

export type Library = typeof libraryShape.runtimeType;

/** The body of the routes that act on one document or folder. */
export const pathRequestShape = defineShape({
    name: '',
});

/** What `AppRoute.CreateDocument` answers. */
export const createdDocumentShape = defineShape({
    id: '',
});

/** The body of `AppRoute.Move`, which renames a document or folder, moves it, or both. */
export const moveRequestShape = defineShape({
    from: '',
    to: '',
});

/**
 * The `c` of Euro-Office's `onRequestInsertImage` event, which says where the image goes. The
 * server signs it into a DocService token, so nothing outside this list may be accepted: DocService
 * reads the same claim as a command to run.
 */
export enum ImageInsertCommand {
    Add = 'add',
    Bullet = 'bullet',
    Change = 'change',
    Control = 'control',
    Fill = 'fill',
    Signature = 'signature',
    Slide = 'slide',
    Watermark = 'watermark',
}

/** The body of `AppRoute.ImageInsert`, which asks to put a stored image into an open document. */
export const imageInsertRequestShape = defineShape({
    /** The image's path inside the documents folder. */
    name: '',
    command: enumShape(ImageInsertCommand),
});

/** What `AppRoute.ImageInsert` answers: the argument of Euro-Office's `insertImage`. */
export const imageInsertShape = defineShape({
    c: '',
    images: [
        {
            fileType: '',
            url: '',
        },
    ],
    token: '',
});
