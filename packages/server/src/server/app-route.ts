import type {HttpStatus, MaybePromise} from '@augment-vir/common';
import type {IncomingMessage, ServerResponse} from 'node:http';
import type {UserRole} from '../user-role.js';
import type {PathMap} from '../util/path-map.js';
import type {AuthClient} from './auth.js';
import type {FileRecords} from './file-records.js';
import type {MarkdownLinkIndex} from './markdown-link-index.js';
import type {MarkdownSessions} from './markdown-sessions.js';

/** The pages and files this process serves itself, beside Euro-Office's own routes. */
export enum AppRoute {
    Root = '/',
    Login = '/login',
    Logout = '/logout',
    List = '/documents',
    /** The page that opens one file. `buildDocumentPath` gives its path for a file's id. */
    Document = '/documents/:documentId',
    File = '/documents/file',
    Callback = '/documents/callback',
    MarkdownScript = '/documents/markdown-editor.js',
    AppScript = '/documents/app.js',
    Library = '/documents/api/library',
    CreateDocument = '/documents/api/create-document',
    CreateFolder = '/documents/api/create-folder',
    Upload = '/documents/api/upload',
    Download = '/documents/download',
    Move = '/documents/api/move',
    Trash = '/documents/api/trash',
    Image = '/documents/image',
    RemoteImage = '/documents/remote-image',
    ImageInsert = '/documents/api/image-insert',
    EuroOfficeScript = '/documents/euro-office-editor.js',
    Settings = '/settings',
    SettingsUsers = '/settings/users',
    Users = '/settings/api/users',
    AddUser = '/settings/api/add-user',
    SetUserRole = '/settings/api/set-user-role',
    SetUserPassword = '/settings/api/set-user-password',
    RemoveUser = '/settings/api/remove-user',
    About = '/about',
    License = '/about/license',
    Notice = '/about/notice',
}

/** The pages inside the settings page's tabs. */
export type SettingsPageRoute = AppRoute.Settings | AppRoute.SettingsUsers;

/** The pages that the app script renders, and moves between without reloading. */
export type AppPageRoute = AppRoute.List | SettingsPageRoute;

/** Who may reach a route. */
export enum RouteAccess {
    /** Anyone, such as the login page. */
    Public = 'public',
    /** A logged in user. */
    Session = 'session',
    /** A logged in user who may manage users. */
    Admin = 'admin',
    /** DocService itself, which has no session and signs its requests instead. */
    DocService = 'docService',
}

export type RouteContext = {
    request: IncomingMessage;
    response: ServerResponse;
    url: URL;
    dataDir: string;
    documentsDir: string;
    /** Where Euro-Office reaches this process to load and save documents. */
    internalOrigin: string;
    authClient: AuthClient;
    /** Each document name's editing session, from the first editor page that opens it until it ends. */
    editingSessions: PathMap<EditingSession>;
    markdownSessions: MarkdownSessions;
    markdownLinks: MarkdownLinkIndex;
    fileRecords: FileRecords;
};

/** A Euro-Office editing session of one document. */
export type EditingSession = {
    /** The id of the file it opened. Another file can take the document's name meanwhile. */
    fileId: string;
    /**
     * Euro-Office's `document.key`. Every editor that opens a document with the same key joins the
     * same session.
     */
    key: string;
    /**
     * Whether DocService has reported an editor in the session. Until then, its editor page may
     * have closed before connecting, which DocService never reports.
     */
    hasEditor: boolean;
    /** Who DocService last reported in the session. */
    userNames: string[];
};

/** What a route learns from passing its {@link RouteAccess} check. */
export type AccessGrant = {
    [RouteAccess.Public]: object;
    [RouteAccess.Session]: {
        userName: string;
        userRole: UserRole;
    };
    [RouteAccess.Admin]: AccessGrant[RouteAccess.Session];
    [RouteAccess.DocService]: {
        /** The `payload` of DocService's signed token, not yet checked against any shape. */
        docServicePayload: unknown;
    };
};

export type RouteDefinition = {
    [Access in RouteAccess]: {
        access: Access;
        handle: (context: Readonly<RouteContext & AccessGrant[Access]>) => MaybePromise<void>;
    };
}[RouteAccess];

/**
 * A request a route refuses because of what the user asked for, such as a name that is taken. It is
 * answered with its `status` and its message as the body, instead of a 500.
 */
export class RequestError extends Error {
    public override readonly name = 'RequestError';
    public readonly status: HttpStatus;

    constructor({status, message}: Readonly<{status: HttpStatus; message: string}>) {
        super(message);
        this.status = status;
    }
}
