/**
 * A modal dialog, such as the photo viewer or a notice the person has to answer, has the keyboard.
 * Page shortcuts listen on the window, where a key pressed in a dialog still arrives, so they check
 * this first.
 */
export const modalDialogOpen = (): boolean => document.querySelector('dialog:modal') !== null;
