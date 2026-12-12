import {OfficeVirHome} from './office-vir-home.element.js';

const root = document.querySelector<HTMLElement>('#home');
if (!root?.dataset.user) {
    throw new Error('The home page is missing its user.');
}

const home = new OfficeVirHome();
home.assignInputs({
    userName: root.dataset.user,
});
root.replaceWith(home);
