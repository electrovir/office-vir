import {PromiseQueue} from '@augment-vir/common';

/**
 * Everything that adds, moves, or trashes a file or folder, or removes a user who may own some,
 * runs here, one at a time, so each record always matches its file and names a user who exists. A
 * disk that is case sensitive would otherwise let two requests take one name in two letter cases,
 * and the second would become the creator of the first one's file. Never wait for a request's body
 * in here, since a slow one would hold up everyone else.
 */
export const namingQueue = new PromiseQueue();
