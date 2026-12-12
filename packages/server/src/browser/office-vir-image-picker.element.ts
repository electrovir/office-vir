import {assertWrap} from '@augment-vir/assert';
import {extractErrorMessage, getEnumValues} from '@augment-vir/common';
import {css, defineElement, defineElementEvent, html, listen, nothing} from 'element-vir';
import {ViraButton, ViraEmphasis, ViraModal} from 'vira';
import {AppRoute} from '../server/app-route.js';
import {findImageContentType, ImageExtension} from '../server/document-formats.js';
import {buildRoute, fetchLibrary, findBaseName, uploadImage} from './library-client.js';

/**
 * A dialog that picks one image out of the documents folder, or uploads a new one into `folder` and
 * picks that. Every editor inserts its images through it.
 */
export const OfficeVirImagePicker = defineElement<{
    /** Where an uploaded image goes, as a path inside the documents folder. */
    folder: string;
}>()({
    tagName: 'office-vir-image-picker',
    events: {
        /** The picked image's path inside the documents folder. */
        imagePick: defineElementEvent<string>(),
        pickerClose: defineElementEvent<void>(),
    },
    styles: css`
        .body {
            display: flex;
            flex-direction: column;
            gap: 16px;
            width: min(640px, 80vw);
        }

        .images {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
            gap: 8px;
            max-height: 50vh;
            overflow-y: auto;

            & button {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 4px;
                padding: 8px;
                border: 1px solid transparent;
                border-radius: 6px;
                background: none;
                color: inherit;
                font: inherit;
                cursor: pointer;

                &:hover,
                &:focus-visible {
                    border-color: currentColor;
                }
            }

            & img {
                width: 100%;
                height: 90px;
                object-fit: contain;
            }

            & span {
                max-width: 100%;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
        }

        .empty {
            opacity: 0.7;
        }

        .error {
            color: light-dark(#b3261e, #f2b8b5);
        }

        .buttons {
            display: flex;
            justify-content: flex-end;
            gap: 8px;
        }

        input[type='file'] {
            display: none;
        }
    `,
    state() {
        return {
            /** Every image in the documents folder, newest first, once they have loaded. */
            imageNames: undefined satisfies ReadonlyArray<string> | undefined as
                | ReadonlyArray<string>
                | undefined,
            error: '',
            isBusy: false,
        };
    },
    init({updateState}) {
        async function loadImages() {
            try {
                updateState({
                    imageNames: (await fetchLibrary()).documents
                        .filter(({name}) => findImageContentType(name))
                        .toSorted((first, second) => second.modifiedAt - first.modifiedAt)
                        .map(({name}) => name),
                });
            } catch (error) {
                updateState({
                    error: extractErrorMessage(error),
                });
            }
        }
        void loadImages();
    },
    render({inputs, state, updateState, dispatch, events, host}) {
        function close() {
            dispatch(
                new events.pickerClose({
                    detail: undefined,
                }),
            );
        }

        return html`
            <${ViraModal.assign({
                open: true,
                modalTitle: 'Insert image',
            })}
                ${listen(ViraModal.events.modalClose, close)}
            >
                <div class="body">
                    ${state.imageNames?.length
                        ? html`
                              <div class="images">
                                  ${state.imageNames.map((name) => {
                                      return html`
                                          <button
                                              data-test-id="picker-image"
                                              ${listen('click', () => {
                                                  dispatch(
                                                      new events.imagePick({
                                                          detail: name,
                                                      }),
                                                  );
                                              })}
                                          >
                                              <img
                                                  loading="lazy"
                                                  alt=""
                                                  src=${buildRoute(AppRoute.Image, {
                                                      name,
                                                  })}
                                              />
                                              <span>${findBaseName(name)}</span>
                                          </button>
                                      `;
                                  })}
                              </div>
                          `
                        : html`
                              <div class="empty">
                                  ${state.imageNames
                                      ? 'There are no images yet. Upload one to insert it.'
                                      : 'Loading the images.'}
                              </div>
                          `}
                    ${state.error
                        ? html`
                              <div class="error" role="alert">${state.error}</div>
                          `
                        : nothing}
                    <div class="buttons">
                        <${ViraButton.assign({
                            text: 'Cancel',
                            buttonEmphasis: ViraEmphasis.Subtle,
                        })}
                            ${listen('click', close)}
                        ></${ViraButton}>
                        <${ViraButton.assign({
                            text: 'Upload',
                            isDisabled: state.isBusy,
                        })}
                            ${listen('click', () => {
                                if (!state.isBusy) {
                                    host.shadowRoot
                                        .querySelector<HTMLInputElement>('input[type=file]')
                                        ?.click();
                                }
                            })}
                        ></${ViraButton}>
                        <input
                            type="file"
                            accept=${getEnumValues(ImageExtension).join(',')}
                            ${listen('change', async (event) => {
                                const input = assertWrap.instanceOf(event.target, HTMLInputElement);
                                const file = input.files?.[0];
                                /**
                                 * A browser fires no `change` event when the same file is picked
                                 * again while the input still holds it.
                                 */
                                input.value = '';
                                if (!file) {
                                    return;
                                }
                                updateState({
                                    isBusy: true,
                                    error: '',
                                });
                                try {
                                    dispatch(
                                        new events.imagePick({
                                            detail: await uploadImage({
                                                file,
                                                folder: inputs.folder,
                                            }),
                                        }),
                                    );
                                } catch (error) {
                                    updateState({
                                        error: extractErrorMessage(error),
                                    });
                                } finally {
                                    updateState({
                                        isBusy: false,
                                    });
                                }
                            })}
                        />
                    </div>
                </div>
            </${ViraModal}>
        `;
    },
});

/**
 * Shows the picker over the page until the user picks an image or closes it. Gives the picked
 * image's path inside the documents folder, or `undefined` when the picker was closed.
 */
export function pickImage(folder: string) {
    const picker = new OfficeVirImagePicker();
    picker.assignInputs({
        folder,
    });
    document.body.append(picker);
    return new Promise<string | undefined>((resolve) => {
        picker.addEventListener(OfficeVirImagePicker.events.imagePick.type, (event) => {
            picker.remove();
            resolve(
                event instanceof OfficeVirImagePicker.events.imagePick ? event.detail : undefined,
            );
        });
        picker.addEventListener(OfficeVirImagePicker.events.pickerClose.type, () => {
            picker.remove();
            resolve(undefined);
        });
    });
}
