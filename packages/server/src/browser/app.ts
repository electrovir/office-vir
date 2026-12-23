import {assertWrap} from '@augment-vir/assert';
import {UserRole} from '../user-role.js';
import {OfficeVirApp} from './office-vir-app.element.js';

const root = document.querySelector<HTMLElement>('#app');
if (!root?.dataset.user) {
    throw new Error('The page is missing its user.');
}

const app = new OfficeVirApp();
app.assignInputs({
    userName: root.dataset.user,
    userRole: assertWrap.isEnumValue(root.dataset.role, UserRole),
});
root.replaceWith(app);
