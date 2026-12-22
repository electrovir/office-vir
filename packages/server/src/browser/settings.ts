import {assertWrap} from '@augment-vir/assert';
import {UserRole} from '../user-role.js';
import {OfficeVirSettings, settingsPages} from './office-vir-settings.element.js';

const root = document.querySelector<HTMLElement>('#settings');
if (!root?.dataset.user) {
    throw new Error('The settings page is missing its user.');
}

const settings = new OfficeVirSettings();
settings.assignInputs({
    userName: root.dataset.user,
    userRole: assertWrap.isEnumValue(root.dataset.role, UserRole),
    openPage: assertWrap.isKeyOf(globalThis.location.pathname, settingsPages),
});
root.replaceWith(settings);
