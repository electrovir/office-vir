/**
 * Where the markdown editor's WebSocket connects, split the way `y-websocket`'s provider builds its
 * URL: `<directory>/<room>?name=<file name>`. The server and the browser bundle share it.
 */
export const markdownSocketRoute = {
    directory: '/documents',
    room: 'markdown-socket',
} as const;

export const markdownSocketPath = `${markdownSocketRoute.directory}/${markdownSocketRoute.room}`;

/** The name of the `Y.Text` that holds the file's contents. */
export const markdownTextName = 'markdown';
