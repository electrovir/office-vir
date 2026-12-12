import {extractExtension, replaceExtension} from '@augment-vir/common';
import {marked} from 'marked';
import type {Content} from 'pdfmake';
import {buildImageUrl} from '../markdown-links.js';

const blockTag = String.raw`<\/?(?:p|div|h[1-6]|ul|ol|li|blockquote|pre|hr|table|thead|tbody|tr|th|td)\b[^>]*>`;
/**
 * Html-to-pdfmake turns whitespace between tags into blank lines, and marked puts a newline after
 * every block tag. Whitespace between inline tags is left alone because it separates words.
 */
const whitespaceBetweenBlockTags = new RegExp(String.raw`(${blockTag})\s+(?=${blockTag})`, 'gi');

/** The widest an image is drawn into the PDF, in pixels, which keeps a photo from bloating it. */
const maxImagePixelWidth = 1500;

/** In points, on every side of the page. */
const pageMargin = 50;
/** The width of pdfmake's default page size, A4, in points. */
const pageWidth = 595.28;
const pageContentWidth = pageWidth - 2 * pageMargin;

/**
 * `source` redrawn as a PNG `data:` address, which pdfmake can draw whatever format the image came
 * in, with the image's own width. Rejects when the image can't be loaded or shown.
 */
async function drawAsPng(source: string) {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(image.naturalWidth, maxImagePixelWidth);
    canvas.height = (image.naturalHeight * canvas.width) / image.naturalWidth;
    const context = canvas.getContext('2d');
    if (!context || !canvas.width || !canvas.height) {
        throw new Error('The image has no size to draw.');
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
        source: canvas.toDataURL('image/png'),
        width: image.naturalWidth,
    };
}

async function preparePdfHtml({
    content,
    documentName,
}: Readonly<{content: string; documentName: string}>) {
    const template = document.createElement('template');
    template.innerHTML = await marked.parse(content);
    await Promise.all(
        [...template.content.querySelectorAll('img')].map(async (image) => {
            try {
                const drawn = await drawAsPng(
                    buildImageUrl({
                        source: image.getAttribute('src') || '',
                        documentName,
                    }),
                );
                image.removeAttribute('height');
                image.setAttribute(
                    'width',
                    String(Math.min(image.width || drawn.width, pageContentWidth)),
                );
                image.setAttribute('src', drawn.source);
            } catch {
                /** An unreadable image would abort the entire pdfmake download. */
                image.replaceWith(
                    image.alt ? `[Image unavailable: ${image.alt}]` : '[Image unavailable]',
                );
            }
        }),
    );
    return template.innerHTML;
}

/**
 * Builds a PDF from the markdown and downloads it, named after `fileName` with a `.pdf` extension.
 * Uses the PDF format's built-in Helvetica and Courier fonts so no font files have to be fetched,
 * but those fonts can't draw characters outside Western European scripts (such as emoji).
 */
export async function downloadMarkdownPdf({
    fileName,
    documentName,
    content,
}: Readonly<{
    fileName: string;
    /** The markdown file's path inside the documents folder, which its image paths start from. */
    documentName: string;
    content: string;
}>) {
    const [
        {default: pdfMake},
        {default: htmlToPdfmake},
    ] = await Promise.all([
        import('pdfmake'),
        import('html-to-pdfmake'),
    ]);
    Object.assign(globalThis, {
        pdfMake,
    });
    await import('./pdf-standard-fonts.js');

    /** Merged into html-to-pdfmake's default heading styles, which only have a bottom margin. */
    const headingStyle = {
        marginTop: 10,
    };
    const codeStyle = {
        font: 'Courier',
        fontSize: 10,
        background: '#eeeeee',
    };

    await pdfMake
        .createPdf({
            info: {
                title: extractExtension(fileName).basename,
            },
            pageMargins: pageMargin,
            defaultStyle: {
                font: 'Helvetica',
                fontSize: 11,
                lineHeight: 1.25,
            },
            /** Html-to-pdfmake types its output as loose objects, which pdfmake rejects. */
            content: htmlToPdfmake(
                (
                    await preparePdfHtml({
                        content,
                        documentName,
                    })
                )
                    .replaceAll(whitespaceBetweenBlockTags, '$1')
                    /**
                     * A `blockquote` default style lands on the quote's paragraphs, whose own
                     * margins override it, so the indent goes on the quote node itself.
                     */
                    .replaceAll('<blockquote>', `<blockquote data-pdfmake='{"margin":[12,0,0,0]}'>`)
                    .trim(),
                {
                    defaultStyles: {
                        code: codeStyle,
                        pre: {
                            ...codeStyle,
                            margin: [
                                0,
                                5,
                                0,
                                10,
                            ],
                            preserveLeadingSpaces: true,
                        },
                        blockquote: {
                            color: '#555555',
                            italics: false,
                        },
                        h1: headingStyle,
                        h2: headingStyle,
                        h3: headingStyle,
                        h4: headingStyle,
                        h5: headingStyle,
                        h6: headingStyle,
                        li: {
                            marginBottom: 3,
                        },
                        ul: {
                            marginBottom: 10,
                        },
                        ol: {
                            marginBottom: 10,
                        },
                    },
                },
            ) satisfies ReturnType<typeof htmlToPdfmake> as Content,
        })
        .download(
            replaceExtension({
                path: fileName,
                newExtension: '.pdf',
            }),
        );
}
