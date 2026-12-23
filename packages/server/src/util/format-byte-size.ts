import {
    type AnyByteSize,
    ByteUnit,
    bytesPerUnit,
    convertByteSize,
    orderedByteUnits,
    removeSuffix,
} from '@augment-vir/common';

/** Writes `size` in the largest unit it fills, in the user's own locale, such as `1.5 MB`. */
export function formatByteSize(size: Readonly<AnyByteSize>) {
    const {bytes} = convertByteSize(size, {
        bytes: true,
    });
    const unit = orderedByteUnits.findLast((unit) => bytes >= bytesPerUnit[unit]) || ByteUnit.Bytes;
    return (bytes / bytesPerUnit[unit]).toLocaleString(undefined, {
        style: 'unit',
        /** `Intl` names its units in the singular. */
        unit: removeSuffix({
            value: unit,
            suffix: 's',
        }),
        unitDisplay: unit === ByteUnit.Bytes ? 'long' : 'short',
        maximumFractionDigits: 1,
    });
}
