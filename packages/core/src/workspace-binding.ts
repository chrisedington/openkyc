/**
 * The header in which the console names the workspace it shows. A browser's session works in one
 * workspace at a time, and another tab can move it; the server compares this name with the
 * session's workspace and refuses the request when they differ. It is only ever compared: the
 * workspace a request acts in always comes from the session.
 */
export const WORKSPACE_HEADER = 'x-openkyc-workspace';

/** The error code of that refusal. */
export const WORKSPACE_CHANGED = 'workspace_changed';
