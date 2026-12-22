import {check} from '@augment-vir/assert';
import {type AnyByteSize, extractExtension, HttpStatus} from '@augment-vir/common';
import {RequestError} from './app-route.js';

/** Which editor opens a document. */
export enum Editor {
    EuroOffice = 'euroOffice',
    Markdown = 'markdown',
}

/** Euro-Office's `documentType`: which of its editors opens a document. */
export enum EuroOfficeEditorType {
    Word = 'word',
    Cell = 'cell',
    Slide = 'slide',
}

/** The file extensions this server opens. */
export enum DocumentExtension {
    Docx = '.docx',
    Xlsx = '.xlsx',
    Pptx = '.pptx',
    Markdown = '.md',
}

export type DocumentFormat =
    | {
          editor: Editor.EuroOffice;
          euroOfficeType: EuroOfficeEditorType;
      }
    | {
          editor: Editor.Markdown;
      };

/**
 * The largest document this server takes, from an editor's save or an upload. The same limit
 * DocService's FileConverter puts on its own downloads.
 */
export const maxDocumentSize = {
    megabytes: 500,
} as const satisfies AnyByteSize;

/**
 * The largest image this server stores or loads from another site. The same limit DocService puts
 * on an image it inserts.
 */
export const maxImageSize = {
    megabytes: 25,
} as const satisfies AnyByteSize;

/** The `content-type` of each kind of image this server serves. */
export enum ImageContentType {
    Png = 'image/png',
    Jpeg = 'image/jpeg',
    Gif = 'image/gif',
    Webp = 'image/webp',
    Svg = 'image/svg+xml',
}

/**
 * The image files this server stores beside the documents, for the documents to show. It has no
 * editor for them.
 */
export enum ImageExtension {
    Png = '.png',
    Jpg = '.jpg',
    Jpeg = '.jpeg',
    Gif = '.gif',
    Webp = '.webp',
    Svg = '.svg',
}

const imageContentTypes: Readonly<Record<ImageExtension, ImageContentType>> = {
    [ImageExtension.Png]: ImageContentType.Png,
    [ImageExtension.Jpg]: ImageContentType.Jpeg,
    [ImageExtension.Jpeg]: ImageContentType.Jpeg,
    [ImageExtension.Gif]: ImageContentType.Gif,
    [ImageExtension.Webp]: ImageContentType.Webp,
    [ImageExtension.Svg]: ImageContentType.Svg,
};

/** The documents this server opens. */
const documentFormats: Readonly<Record<DocumentExtension, DocumentFormat>> = {
    [DocumentExtension.Docx]: {
        editor: Editor.EuroOffice,
        euroOfficeType: EuroOfficeEditorType.Word,
    },
    [DocumentExtension.Xlsx]: {
        editor: Editor.EuroOffice,
        euroOfficeType: EuroOfficeEditorType.Cell,
    },
    [DocumentExtension.Pptx]: {
        editor: Editor.EuroOffice,
        euroOfficeType: EuroOfficeEditorType.Slide,
    },
    [DocumentExtension.Markdown]: {
        editor: Editor.Markdown,
    },
};

/** The format of the file `name`, or `undefined` when this server doesn't open it. */
export function findDocumentFormat(name: string) {
    const {extension} = extractExtension(name);
    return check.isEnumValue(extension, DocumentExtension) ? documentFormats[extension] : undefined;
}

/**
 * The content type the image file `name` is served with, or `undefined` when its extension, in any
 * letter case, is not an {@link ImageExtension}.
 */
export function findImageContentType(name: string) {
    const extension = extractExtension(name).extension.toLowerCase();
    return check.isEnumValue(extension, ImageExtension) ? imageContentTypes[extension] : undefined;
}

/** Whether the documents folder takes the file `name`: a document or an image, by its extension. */
export function isStoredFile(name: string) {
    return !!(findDocumentFormat(name) || findImageContentType(name));
}

/**
 * Whether `path` has a `#` or `?`. `extractExtension` reads those as the start of a URL's hash or
 * query, so it finds no extension on a file with one anywhere in its path.
 */
export function hasReservedCharacter(path: string) {
    return /[#?]/.test(path);
}

/**
 * Throws a 400 when nothing new may be stored at `path` because it {@link hasReservedCharacter}.
 * Only for new paths: a folder that already has such a name must stay possible to rename or trash.
 */
export function assertNoReservedCharacter(path: string) {
    if (hasReservedCharacter(path)) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${path}' can't be used because names can't contain # or ?.`,
        });
    }
}

/**
 * `rawPath` as a path inside the documents folder, such as `taxes/2026.xlsx`, or `undefined` when
 * it could reach outside it or into a hidden file: an absolute path, an empty or `..` segment, any
 * segment that starts with a dot, or any segment with a backslash.
 */
export function findSafePath(rawPath: string) {
    return rawPath
        .split('/')
        .every((segment) => segment && !segment.startsWith('.') && !segment.includes('\\'))
        ? rawPath
        : undefined;
}

/**
 * `rawName` as the path of a supported document inside the documents folder, with its format.
 * `undefined` when it is not a {@link findSafePath safe path} or not a supported document.
 */
export function findDocument(rawName: string) {
    const name = findSafePath(rawName);
    const format = name && findDocumentFormat(name);
    return name && format
        ? {
              name,
              format,
          }
        : undefined;
}

/** Same as {@link findDocument} but throws a 400 for a name that is not a supported document. */
export function readDocument(rawName: string) {
    const document = findDocument(rawName);
    if (!document) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${rawName}' is not a supported document.`,
        });
    }
    return document;
}

/** {@link findDocument} for the `name` query parameter of `url`. */
export function findDocumentFromUrl(url: Readonly<URL>) {
    return findDocument(url.searchParams.get('name') || '');
}

/** {@link readDocument} for the `name` query parameter of `url`. */
export function readDocumentFromUrl(url: Readonly<URL>) {
    return readDocument(url.searchParams.get('name') || '');
}

/**
 * `rawName` as the path of an image inside the documents folder, with its content type. `undefined`
 * when it is not a {@link findSafePath safe path} or not an image.
 */
function findImage(rawName: string) {
    const name = findSafePath(rawName);
    const contentType = name && findImageContentType(name);
    return name && contentType
        ? {
              name,
              contentType,
          }
        : undefined;
}

/** Same as {@link findImage} but throws a 400 for a name that is not an image. */
export function readImage(rawName: string) {
    const image = findImage(rawName);
    if (!image) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${rawName}' is not a supported image.`,
        });
    }
    return image;
}

/**
 * The `name` query parameter of `url` as the path of a file this server stores, a supported
 * document or an image, or a 400.
 */
export function readStoredFileName(url: Readonly<URL>) {
    const rawName = url.searchParams.get('name') || '';
    const name = (findDocument(rawName) || findImage(rawName))?.name;
    if (!name) {
        throw new RequestError({
            status: HttpStatus.BadRequest,
            message: `'${rawName}' is not a supported document or image.`,
        });
    }
    return name;
}
