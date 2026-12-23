import {createFullDateInUserTimezone, formatPresets, toLocaleString} from 'date-vir';

export function formatTime(milliseconds: number) {
    return toLocaleString(createFullDateInUserTimezone(milliseconds), formatPresets.DatetimeMed);
}
