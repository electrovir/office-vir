import {check} from '@augment-vir/assert';
import {css, type CSSResult, html} from 'element-vir';
import {
    LucideFileTextIcon,
    LucideFolderIcon,
    LucideImageIcon,
    LucideNotebookPenIcon,
    LucidePresentationIcon,
    LucideSheetIcon,
    ViraIcon,
    type ViraIconSvg,
} from 'vira';
import {type Library} from '../library-api.js';
import {DocumentExtension, findFileExtension} from '../server/document-formats.js';

type EntryType = {
    label: string;
    icon: ViraIconSvg;
    iconStyle: CSSResult;
};

/** How each kind of document looks in the list and in the create buttons. */
export const documentTypes: Readonly<Record<DocumentExtension, EntryType>> = {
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

const plainIconStyle = css`
    color: light-dark(#aa6c0b, #f6c064);
`;

const imageType: Readonly<EntryType> = {
    label: 'Image',
    icon: LucideImageIcon,
    iconStyle: plainIconStyle,
};

const folderType: Readonly<EntryType> = {
    label: 'Folder',
    icon: LucideFolderIcon,
    iconStyle: plainIconStyle,
};

/** A folder, or a document or image when `storedFile` is set. */
export type Entry = {
    path: string;
    storedFile: Library['documents'][number] | undefined;
};

export function getEntryType({path, storedFile}: Readonly<Entry>) {
    /** A folder's name can end like a document's. */
    if (!storedFile) {
        return folderType;
    }
    const extension = findFileExtension(path);
    return check.isEnumValue(extension, DocumentExtension) ? documentTypes[extension] : imageType;
}

/** Has the class `entry-icon`, which the element that renders it sets the size of. */
export function renderEntryIcon(entry: Readonly<Entry>) {
    const {icon, iconStyle} = getEntryType(entry);
    return html`
        <${ViraIcon.assign({
            icon,
            fitContainer: true,
        })}
            class="entry-icon"
            style=${iconStyle}
        ></${ViraIcon}>
    `;
}
