import {HttpStatus} from '@augment-vir/common';

/** Why the server doesn't save what an editor holds. */
export enum SaveRefusal {
    /** The file it opened was trashed, moved, or deleted, even if another one has its name now. */
    FileGone = 'file-gone',
    /** Nobody who is editing it may change the file. */
    NoPermission = 'no-permission',
}

export const saveRefusals: Readonly<
    Record<
        SaveRefusal,
        {
            status: HttpStatus;
            message: string;
            /** Whether an editor may stay open to follow the edits of others. */
            isViewable: boolean;
        }
    >
> = {
    [SaveRefusal.FileGone]: {
        status: HttpStatus.Conflict,
        message:
            'The file you opened no longer exists here, so your changes can no longer be saved. Download a copy to keep them.',
        isViewable: false,
    },
    [SaveRefusal.NoPermission]: {
        status: HttpStatus.Forbidden,
        message:
            'You may no longer edit this file, so your changes can no longer be saved. Download a copy to keep them.',
        isViewable: true,
    },
};
